// T36：匿名读取分享文档的 Edge Function。
//
// 为什么不给 anon 直接读 share_tokens：那等于把枚举面暴露给匿名角色，响应里还带
// project_id / doc_version，足够拼出项目信息。这里 service role 读表、只回传一份 doc，
// 不回项目清单、不回素材直链（EXP-06/07/08）。
//
// 失败一律同一文案 + 同一状态码（404）：对「不存在」与「已撤/已过期/项目已回收」区别对待，
// 等于把 token 枚举变成 oracle。
//
// 项目活性直接查 projects.deleted_at_ms：is_project_live(p_id) 只 grant 给 authenticated，
// service role 走 rpc 会被 revoke 挡住（0004 第 35–36 行）。
//
// **不 import 任何远端模块。** 原版是 `import { createClient } from "https://esm.sh/..."`，
// 而 worker 是**在启动阶段**解析这个 import 的：本机取不到 CDN 时整个 worker 起不来，
// 网关只回 `503 {"code":"BOOT_ERROR","message":"Worker failed to boot"}`——看起来像
// "服务端挂了"，实际是"这台机器此刻连不上 esm.sh"。真栈 e2e 也不该依赖公网 CDN。
// 这里总共三次等值查询，PostgREST 一条 fetch 就够，没理由为它引 200KB 的客户端。

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
};
const TOKEN_MIN = 32;
const TOKEN_MAX = 128;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "content-type": "application/json", "cache-control": "no-store" },
  });
}
const notFound = (): Response => json(404, { error: "share_not_found" });

/** service role 的 PostgREST 读；`null` 表示 HTTP 失败（调用方一律回 500，不区分原因）。 */
async function restRows<T>(baseUrl: string, serviceKey: string, path: string): Promise<T[] | null> {
  const response = await fetch(`${baseUrl}/rest/v1/${path}`, {
    headers: {
      // service role key 本身就是 JWT：网关按 bearer 认它，PostgREST 也认
      apikey: serviceKey,
      authorization: `Bearer ${serviceKey}`,
      accept: "application/json",
    },
  });
  if (!response.ok) {
    await response.text(); // 消费掉 body，避免连接未释放
    return null;
  }
  return (await response.json()) as T[];
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "GET" && req.method !== "POST") return json(405, { error: "method_not_allowed" });

  let token = new URL(req.url).searchParams.get("token") ?? "";
  if (req.method === "POST") {
    try {
      const body = (await req.json()) as { token?: unknown };
      if (typeof body.token === "string") token = body.token;
    } catch {
      // body 不是 JSON：继续用 query 里的 token
    }
  }
  if (token.length < TOKEN_MIN || token.length > TOKEN_MAX) return json(400, { error: "invalid_token" });

  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (url === undefined || serviceKey === undefined) return json(500, { error: "misconfigured" });
  const baseUrl = url.replace(/\/+$/, "");

  const tokenRows = await restRows<{
    project_id: string;
    doc_version: number;
    revoked_at_ms: number | null;
    expires_at_ms: number | null;
  }>(
    baseUrl,
    serviceKey,
    `share_tokens?select=project_id,doc_version,revoked_at_ms,expires_at_ms&token=eq.${encodeURIComponent(token)}`,
  );
  if (tokenRows === null) return json(500, { error: "lookup_failed" });
  const row = tokenRows[0];
  if (row === undefined) return notFound();

  const nowMs = Date.now();
  if (row.revoked_at_ms !== null) return notFound();
  if (row.expires_at_ms !== null && row.expires_at_ms <= nowMs) return notFound();

  const projectRows = await restRows<{ deleted_at_ms: number | null }>(
    baseUrl,
    serviceKey,
    `projects?select=deleted_at_ms&id=eq.${encodeURIComponent(row.project_id)}`,
  );
  if (projectRows === null) return json(500, { error: "lookup_failed" });
  const project = projectRows[0];
  if (project === undefined) return notFound();
  if (project.deleted_at_ms !== null) return notFound();

  // 钉快照：版本被 100 条保留策略淘汰后分享必须失效，绝不回退到“当前文档”。
  const snapshotRows = await restRows<{ payload: unknown }>(
    baseUrl,
    serviceKey,
    `doc_versions?select=payload&project_id=eq.${encodeURIComponent(row.project_id)}&version=eq.${String(row.doc_version)}`,
  );
  if (snapshotRows === null) return json(500, { error: "lookup_failed" });
  const snapshot = snapshotRows[0];
  if (snapshot === undefined) return notFound();

  return json(200, { doc: snapshot.payload, version: row.doc_version });
});
