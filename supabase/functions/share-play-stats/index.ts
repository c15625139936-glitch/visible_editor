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
  try {
    const body = (await req.json()) as { token?: unknown };
    if (typeof body.token === "string") token = body.token;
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

  const sessions = await rest<{
    watched_ms: number;
    max_scene: number;
    scene_count: number;
    finished: boolean;
  }>(
    baseUrl,
    serviceKey,
    `share_play_sessions?select=watched_ms,max_scene,scene_count,finished&token=eq.${encodeURIComponent(token)}&order=started_at_ms.desc&limit=${String(MAX_SESSIONS)}`,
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
  });
});
