// P-08：开一个播放会话。播放页一进入、doc 解出来之后调一次。
//
// 为什么由服务端生成 session id：客户端给的 id 等于允许任何人预置/覆盖别人的会话；
// 而且"去重口径 = 会话"这件事要能从数据形状上看出来（id 是 uuid，不是设备号）。
//
// 口径与 `share-resolve` 对齐，但**只判"这条分享还能不能播"**，不取文档：
// 播放页已经在 `share-resolve` 拿到了 doc，这里再取一次就是双倍读库；
// 而会话能不能开，只取决于令牌是否有效（撤回/过期/项目回收一律 404，同一句文案）。
//
// 失败语义：400 参数不合法、404 分享不可用、429 该令牌最近开得太密、500 基础设施失败。
// 429 是**防刷**，不是产品限制：阈值故意给得宽（同一令牌 1 分钟内 60 次），
// 正常播放远达不到，脚本刷量会先撞到它。

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST,OPTIONS",
};
const TOKEN_MIN = 32;
const TOKEN_MAX = 128;
const SLUG_MIN = 22;
const SLUG_MAX = 64;
/** 防刷阈值：同一令牌 1 分钟内最多开这么多会话 */
const RATE_WINDOW_MS = 60_000;
const RATE_LIMIT = 60;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "content-type": "application/json", "cache-control": "no-store" },
  });
}

/** service role 的 PostgREST；返回 null 表示 HTTP 失败（调用方一律 500，不区分原因） */
async function rest<T>(
  baseUrl: string,
  serviceKey: string,
  path: string,
  init?: { method?: string; body?: unknown; prefer?: string },
): Promise<{ status: number; rows: T[] } | null> {
  const response = await fetch(`${baseUrl}/rest/v1/${path}`, {
    method: init?.method ?? "GET",
    headers: {
      apikey: serviceKey,
      authorization: `Bearer ${serviceKey}`,
      accept: "application/json",
      "content-type": "application/json",
      ...(init?.prefer === undefined ? {} : { prefer: init.prefer }),
    },
    ...(init?.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
  if (!response.ok) {
    await response.text();
    return null;
  }
  return { status: response.status, rows: (await response.json()) as T[] };
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json(405, { error: "method_not_allowed" });

  let token = "";
  let slug = "";
  try {
    const body = (await req.json()) as { token?: unknown; slug?: unknown };
    if (typeof body.token === "string") token = body.token;
    if (typeof body.slug === "string") slug = body.slug;
  } catch {
    return json(400, { error: "invalid_body" });
  }
  const bySlug = token === "" && slug !== "";
  if (bySlug) {
    if (slug.length < SLUG_MIN || slug.length > SLUG_MAX) return json(400, { error: "invalid_slug" });
  } else if (token.length < TOKEN_MIN || token.length > TOKEN_MAX) {
    return json(400, { error: "invalid_token" });
  }

  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (url === undefined || serviceKey === undefined) return json(500, { error: "misconfigured" });
  const baseUrl = url.replace(/\/+$/, "");

  // 公开页按 slug 反解到 token：统计一律以 token 为键（同一条分享换档不断档）
  const lookup = bySlug
    ? `share_tokens?select=token,revoked_at_ms,expires_at_ms&slug=eq.${encodeURIComponent(slug)}&kind=eq.public`
    : `share_tokens?select=token,revoked_at_ms,expires_at_ms&token=eq.${encodeURIComponent(token)}`;
  const found = await rest<{ token: string; revoked_at_ms: number | null; expires_at_ms: number | null }>(
    baseUrl,
    serviceKey,
    lookup,
  );
  if (found === null) return json(500, { error: "lookup_failed" });
  const row = found.rows[0];
  if (row === undefined) return json(404, { error: "share_not_found" });

  const nowMs = Date.now();
  if (row.revoked_at_ms !== null) return json(404, { error: "share_not_found" });
  if (row.expires_at_ms !== null && row.expires_at_ms <= nowMs) return json(404, { error: "share_not_found" });

  // 防刷：数一下这个窗口里已经开了多少会话。查询失败不放行——宁可少记一场，也不给刷量留口子
  const windowStart = nowMs - RATE_WINDOW_MS;
  const recent = await rest<{ id: string }>(
    baseUrl,
    serviceKey,
    `share_play_sessions?select=id&token=eq.${encodeURIComponent(row.token)}&started_at_ms=gte.${String(windowStart)}`,
  );
  if (recent === null) return json(500, { error: "rate_check_failed" });
  if (recent.rows.length >= RATE_LIMIT) return json(429, { error: "too_many_sessions" });

  const inserted = await rest<{ id: string }>(baseUrl, serviceKey, "share_play_sessions", {
    method: "POST",
    // last_seen_at_ms 从第一秒就有值：`now() - last_seen < 30s` 是"还在看"的唯一依据，
    // 不能等第一次心跳（5s）才写，否则刚进页面的那几秒看起来像"从未活跃"
    body: { token: row.token, started_at_ms: nowMs, last_seen_at_ms: nowMs },
    prefer: "return=representation",
  });
  if (inserted === null) return json(500, { error: "insert_failed" });
  const session = inserted.rows[0];
  if (session === undefined) return json(500, { error: "insert_failed" });

  return json(200, { sessionId: session.id, startedAtMs: nowMs });
});
