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
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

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
  const db = createClient(url, serviceKey, { auth: { persistSession: false } });

  const { data: row, error: tokenError } = await db
    .from("share_tokens")
    .select("project_id,doc_version,revoked_at_ms,expires_at_ms")
    .eq("token", token)
    .maybeSingle();
  if (tokenError !== null) return json(500, { error: "lookup_failed" });
  if (row === null) return notFound();

  const revokedAt = (row as { revoked_at_ms: number | null }).revoked_at_ms;
  const expiresAt = (row as { expires_at_ms: number | null }).expires_at_ms;
  const nowMs = Date.now();
  if (revokedAt !== null) return notFound();
  if (expiresAt !== null && expiresAt <= nowMs) return notFound();

  const projectId = (row as { project_id: string }).project_id;
  const version = (row as { doc_version: number }).doc_version;

  const { data: project, error: projectError } = await db
    .from("projects")
    .select("deleted_at_ms")
    .eq("id", projectId)
    .maybeSingle();
  if (projectError !== null) return json(500, { error: "lookup_failed" });
  if (project === null) return notFound();
  if ((project as { deleted_at_ms: number | null }).deleted_at_ms !== null) return notFound();

  // 钉快照：版本被 100 条保留策略淘汰后分享必须失效，绝不回退到“当前文档”。
  const { data: snapshot, error: snapshotError } = await db
    .from("doc_versions")
    .select("payload")
    .eq("project_id", projectId)
    .eq("version", version)
    .maybeSingle();
  if (snapshotError !== null) return json(500, { error: "lookup_failed" });
  if (snapshot === null) return notFound();

  return json(200, { doc: (snapshot as { payload: unknown }).payload, version });
});
