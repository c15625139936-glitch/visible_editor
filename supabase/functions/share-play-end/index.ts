// P-08：结束一个播放会话（补观看时长 / 跳出位置 / 是否看完）。
//
// 三条口径：
// ① **幂等**：只有 `ended_at_ms is null` 的行会被更新，第二次调用返回 `stored: false`。
//    另外支持 `final: false` 的**心跳**：只更新进度、不写 `ended_at_ms`。
//    这条是给"卸载时请求必丢"用的——跨域带 `apikey`/`authorization` 必须先预检，
//    而预检在 `pagehide` 那一刻经常来不及完成，真机第一次验收就整条 end 都没到。
//    心跳每 5s 落一次，最坏情况只差 5s，不依赖浏览器赏不赏脸。
//    播放页在 `pagehide` 与 `visibilitychange` 两处都会尝试上报（其中一个经常不触发），
//    没有幂等就会把最后一次心跳的时间盖掉第一次的。
// ② **只补不收口**：`ended_at_ms` 一旦写上就不再改；后续心跳若还来，一律当已结束。
// ③ **不做时间推算**：`watched_ms` 由客户端累加后上报，服务端只做区间校验
//    （0 ≤ watched ≤ 从开始到现在的真实时长 + 5s 余量）。浏览器切后台会掐定时器，
//    服务端按墙钟算出来的时长会系统性偏短，反而失真。
//
// 传入的 session id 必须是 uuid：PostgREST 的 `id=eq.` 不做类型校验，脏值会变成 500。

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST,OPTIONS",
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** 允许的时钟误差：客户端报的 watched_ms 不该超过真实经过时长太多 */
const CLOCK_SLACK_MS = 5_000;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "content-type": "application/json", "cache-control": "no-store" },
  });
}

async function rest<T>(
  baseUrl: string,
  serviceKey: string,
  path: string,
  init?: { method?: string; body?: unknown; prefer?: string },
): Promise<{ rows: T[] } | null> {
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
  return { rows: (await response.json()) as T[] };
}

/** 夹进合法区间的整数；非数字一律 0（宁可少记，不写 NaN 进库） */
function safeInt(value: unknown, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return min;
  return Math.max(min, Math.min(Math.floor(value), max));
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json(405, { error: "method_not_allowed" });

  let sessionId = "";
  let watchedMs = 0;
  let maxScene = 0;
  let sceneCount = 0;
  let finished = false;
  /** 缺省 true：老客户端只在离开时发一次，语义不变 */
  let final = true;
  try {
    const body = (await req.json()) as Record<string, unknown>;
    if (typeof body.sessionId === "string") sessionId = body.sessionId;
    watchedMs = safeInt(body.watchedMs, 0, 24 * 60 * 60 * 1000);
    maxScene = safeInt(body.maxScene, 0, 10_000);
    sceneCount = safeInt(body.sceneCount, 0, 10_000);
    finished = body.finished === true;
    if (body.final === false) final = false;
  } catch {
    return json(400, { error: "invalid_body" });
  }
  if (!UUID.test(sessionId)) return json(400, { error: "invalid_session" });

  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (url === undefined || serviceKey === undefined) return json(500, { error: "misconfigured" });
  const baseUrl = url.replace(/\/+$/, "");

  const existing = await rest<{ started_at_ms: number; ended_at_ms: number | null }>(
    baseUrl,
    serviceKey,
    `share_play_sessions?select=started_at_ms,ended_at_ms&id=eq.${sessionId}`,
  );
  if (existing === null) return json(500, { error: "lookup_failed" });
  const row = existing.rows[0];
  if (row === undefined) return json(404, { error: "session_not_found" });
  if (row.ended_at_ms !== null) return json(200, { stored: false, reason: "already_ended" });

  const nowMs = Date.now();
  const elapsed = Math.max(0, nowMs - row.started_at_ms);
  const watched = Math.min(watchedMs, elapsed + CLOCK_SLACK_MS);

  // 心跳只写进度；final 才封口。`ended_at_ms is null` 这个过滤条件让两种请求互不踩：
  // 封口之后再来心跳一律命中 0 行（返回 stored:false），不会把已结束的会话改回去。
  const patched = await rest<{ id: string }>(
    baseUrl,
    serviceKey,
    `share_play_sessions?id=eq.${sessionId}&ended_at_ms=is.null`,
    {
      method: "PATCH",
      body: {
        // 每次（心跳或封口）都刷新"最后一次听到它"：这是判断会话是否还活着的唯一可靠信号。
        // `ended_at_ms` 只由 final 写，且是 best-effort——卸载请求在浏览器里经常发不出去。
        last_seen_at_ms: nowMs,
        ...(final ? { ended_at_ms: nowMs } : {}),
        watched_ms: watched,
        max_scene: maxScene,
        scene_count: sceneCount,
        finished,
      },
      prefer: "return=representation",
    },
  );
  if (patched === null) return json(500, { error: "update_failed" });
  // 并发下两个 end 同时到达：只有一个能命中 `ended_at_ms is null`，另一个按幂等返回
  if (patched.rows.length === 0) return json(200, { stored: false, reason: "already_ended" });
  return json(200, { stored: true, final, watchedMs: watched });
});
