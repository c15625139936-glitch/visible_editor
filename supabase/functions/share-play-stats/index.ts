// P-08：作者侧查访问统计。三个数字：播放次数（会话数）、平均观看时长、场景跳出分布。
//
// 为什么不是一条 SQL 视图 / RPC：
// ① `share_play_sessions` 刻意"零策略"（anon 读不到），若给作者开一条 select 策略，
//    等于把整张会话明细暴露给任何登录用户（策略只能判"是不是我的项目"，判不了"只给聚合"）；
// ② 聚合结果很小（十几个分段），明细可能上万行——让服务端聚合完再回，客户端不背明细。
//
// 认人靠调用者的 JWT：先用 anon key 调 `/auth/v1/user` 拿到 user id，
// 再用 service role 查 `share_tokens → projects.owner_id` 比对。**比对不上返回 404**，
// 与"分享不存在"同一句话——区分开就等于把"某 token 属于别人"变成可探测的信息。

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST,OPTIONS",
};
const TOKEN_MIN = 32;
const TOKEN_MAX = 128;
/** 明细上限：超过这个数的作品要么是爆款、要么被刷了，聚合只取最近这么多场 */
const MAX_SESSIONS = 5000;
/**
 * 允许的时间窗（天）。请求里 `days` 只认这几个值——不开放任意天数。
 *
 * 为什么不给任意值：`days=3` 这种数字没有稳定口径（周中看三天、周一看三天，含义不同），
 * 而 UI 只有「全部 / 最近 7 天」两个按钮；放开任意值等于让一个猜出来的参数改变口径，
 * 却没有任何界面能显示"你现在看的是 3 天"。非法值**不报错、退回全部**，
 * 但响应里回的是实际生效的窗口，所以界面不会被骗。
 */
const ALLOWED_DAYS = new Set([7]);
const DAY_MS = 86_400_000;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "content-type": "application/json", "cache-control": "no-store" },
  });
}

async function rest<T>(
  baseUrl: string,
  key: string,
  path: string,
  headers?: Record<string, string>,
): Promise<{ rows: T[] } | null> {
  const response = await fetch(`${baseUrl}/rest/v1/${path}`, {
    headers: {
      apikey: key,
      authorization: `Bearer ${key}`,
      accept: "application/json",
      ...headers,
    },
  });
  if (!response.ok) {
    await response.text();
    return null;
  }
  return { rows: (await response.json()) as T[] };
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json(405, { error: "method_not_allowed" });

  let token = "";
  let requestedDays: number | null = null;
  try {
    const body = (await req.json()) as { token?: unknown; days?: unknown };
    if (typeof body.token === "string") token = body.token;
    if (typeof body.days === "number" && Number.isInteger(body.days) && ALLOWED_DAYS.has(body.days)) {
      requestedDays = body.days;
    }
  } catch {
    return json(400, { error: "invalid_body" });
  }
  if (token.length < TOKEN_MIN || token.length > TOKEN_MAX) return json(400, { error: "invalid_token" });

  const authorization = req.headers.get("authorization") ?? "";
  if (!authorization.toLowerCase().startsWith("bearer ")) return json(401, { error: "missing_token" });

  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (url === undefined || serviceKey === undefined || anonKey === undefined) {
    return json(500, { error: "misconfigured" });
  }
  const baseUrl = url.replace(/\/+$/, "");

  // 认人：JWT 交给 auth 服务校验，不在函数里自己解 jwt（密钥轮换、过期、撤销都归它管）
  const whoami = await fetch(`${baseUrl}/auth/v1/user`, {
    headers: { apikey: anonKey, authorization },
  });
  if (!whoami.ok) {
    await whoami.text();
    return json(401, { error: "invalid_token" });
  }
  const user = (await whoami.json()) as { id?: unknown };
  if (typeof user.id !== "string") return json(401, { error: "invalid_token" });

  const tokenRows = await rest<{ project_id: string }>(
    baseUrl,
    serviceKey,
    `share_tokens?select=project_id&token=eq.${encodeURIComponent(token)}`,
  );
  if (tokenRows === null) return json(500, { error: "lookup_failed" });
  const share = tokenRows.rows[0];
  if (share === undefined) return json(404, { error: "share_not_found" });

  const projectRows = await rest<{ owner_id: string }>(
    baseUrl,
    serviceKey,
    `projects?select=owner_id&id=eq.${encodeURIComponent(share.project_id)}`,
  );
  if (projectRows === null) return json(500, { error: "lookup_failed" });
  const project = projectRows.rows[0];
  if (project === undefined || project.owner_id !== user.id) return json(404, { error: "share_not_found" });

  // 窗口由**服务端**过滤：客户端手里没有明细，切窗口只能再请求一次。
  // cutoff 用服务端时钟，不用客户端传时间戳——客户端时钟可以随便改。
  const sinceMs = requestedDays === null ? null : Date.now() - requestedDays * DAY_MS;
  const windowFilter =
    sinceMs === null ? "" : `&started_at_ms=gte.${String(sinceMs)}`;

  const sessions = await rest<{
    watched_ms: number;
    max_scene: number;
    scene_count: number;
    finished: boolean;
    started_at_ms: number;
  }>(
    baseUrl,
    serviceKey,
    `share_play_sessions?select=watched_ms,max_scene,scene_count,finished,started_at_ms&token=eq.${encodeURIComponent(token)}${windowFilter}&order=started_at_ms.desc&limit=${String(MAX_SESSIONS)}`,
  );
  if (sessions === null) return json(500, { error: "lookup_failed" });

  const rows = sessions.rows;
  let watchedTotal = 0;
  let finishedCount = 0;
  let sceneTotal = 0;
  const histogram = new Map<number, number>();
  for (const row of rows) {
    watchedTotal += row.watched_ms;
    if (row.finished) finishedCount += 1;
    sceneTotal += row.scene_count;
    histogram.set(row.max_scene, (histogram.get(row.max_scene) ?? 0) + 1);
  }

  // 跳出分布按场景序号排序输出：前端画条形图不该再排一次
  const buckets = [...histogram.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([scene, count]) => ({ scene, count }));

  return json(200, {
    sessions: rows.length,
    // 平均观看时长：没有会话时是 0，不是 null——前端少一个分支
    avgWatchedMs: rows.length === 0 ? 0 : Math.round(watchedTotal / rows.length),
    // 看完率一并给：作者最关心的两个数字是"看了多久"和"看完没"
    finishedSessions: finishedCount,
    // 平均场景数：作品后续变长时，历史会话的 scene_count 会偏小，这个中位数能看出偏差量级
    avgSceneCount: rows.length === 0 ? 0 : Math.round(sceneTotal / rows.length),
    buckets,
    truncated: rows.length >= MAX_SESSIONS,
    // 实际生效的窗口（不是请求里那个）：非法/缺省都回 null，界面据此显示"全部"
    windowDays: requestedDays,
    sinceMs,
  });
});
