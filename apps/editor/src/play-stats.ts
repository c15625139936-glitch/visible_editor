/**
 * `P-08` 作者侧访问统计的读口。
 *
 * 为什么是一个独立的小模块而不是往 `DataApi` 上加方法：
 * `share_play_sessions` 对 anon/authenticated **零策略**（见 `0010_*.sql`），
 * 作者也拿不到明细——聚合只能由 `share-play-stats` 这个 Edge Function 用 service role 算完再回。
 * 它既不是"表查询"，也不该混进 `DataApi` 那套 PostgREST 语义里。
 *
 * 三条口径：
 * ① 401 与 404 分开说：401 = 没登录/令牌过期（该去配 `VITE_SUPABASE_ACCESS_TOKEN`），
 *    404 = 这条分享不属于你或已不存在（与匿名侧同一句话，不区分）；
 * ② 服务端不回明细，只回四个数字 + 直方图，所以这一层不做任何聚合；
 * ③ 没有 access token 时**直接失败**，不发请求——发出去也只会拿到 401，
 *    而在界面上表现为"统计坏了"比"没配 token"难查得多。
 *
 * 时间窗（`days`）：由服务端过滤 `started_at_ms` 之后再聚合，**客户端不算窗口**——
 * 客户端手里没有明细（服务端刻意不回明细，见 ①），算不了。所以切换窗口＝再请求一次，
 * 而不是本地切片。`days` 不传 = 全部时间；服务端把实际生效的窗口回在 `windowDays` 里，
 * 界面照它显示，不照请求参数显示（请求发 7 和服务端认 7 是两件事，前者不该被信任）。
 */
import type { DataResult } from "@repo/data";

export interface PlayStatsBucket {
  /** 跳到的最远场景下标（0 基） */
  readonly scene: number;
  readonly count: number;
}

export interface PlayStats {
  /** 播放次数 = 会话数（不是请求数） */
  readonly sessions: number;
  /** 平均观看时长（毫秒）；没有会话时为 0 */
  readonly avgWatchedMs: number;
  readonly finishedSessions: number;
  /** 会话里记录的场景总数均值：作品后续变长时，这个值会比当前幕数小 */
  readonly avgSceneCount: number;
  readonly buckets: readonly PlayStatsBucket[];
  /** 明细被截断（作品太火或被刷），统计只覆盖最近 N 场 */
  readonly truncated: boolean;
  /**
   * 服务端实际生效的时间窗（天）；`null` / 缺省 = 全部时间。
   * 读**服务端回的**而不是请求时传的：老版本函数不认 `days`，回的就是全部。
   */
  readonly windowDays?: number | null;
}

export interface PlayStatsConfig {
  readonly url: string;
  readonly anonKey: string;
  /** 作者的访问令牌（`VITE_SUPABASE_ACCESS_TOKEN`）。空 = 这一层直接失败 */
  readonly accessToken: string | undefined;
}

const ENDPOINT = "/functions/v1/share-play-stats";

function parseStats(value: unknown): PlayStats | null {
  if (typeof value !== "object" || value === null) return null;
  const body = value as Record<string, unknown>;
  const num = (key: string): number | null => {
    const raw = body[key];
    return typeof raw === "number" && Number.isFinite(raw) ? raw : null;
  };
  const sessions = num("sessions");
  const avgWatchedMs = num("avgWatchedMs");
  const finishedSessions = num("finishedSessions");
  const avgSceneCount = num("avgSceneCount");
  if (sessions === null || avgWatchedMs === null || finishedSessions === null || avgSceneCount === null) {
    return null;
  }
  const rawBuckets = body["buckets"];
  const buckets: PlayStatsBucket[] = [];
  if (Array.isArray(rawBuckets)) {
    for (const item of rawBuckets) {
      if (typeof item !== "object" || item === null) continue;
      const scene = (item as Record<string, unknown>)["scene"];
      const count = (item as Record<string, unknown>)["count"];
      if (typeof scene === "number" && typeof count === "number") buckets.push({ scene, count });
    }
  }
  return {
    sessions,
    avgWatchedMs,
    finishedSessions,
    avgSceneCount,
    buckets,
    truncated: body["truncated"] === true,
    windowDays: typeof body["windowDays"] === "number" ? body["windowDays"] : null,
  };
}

export async function readPlayStats(
  config: PlayStatsConfig,
  token: string,
  deps: { readonly days?: number | null; readonly fetch?: typeof fetch } = {},
): Promise<DataResult<PlayStats>> {
  const accessToken = config.accessToken ?? "";
  if (accessToken === "") {
    return {
      ok: false,
      error: {
        code: "UNAUTHORIZED",
        message: "没有作者访问令牌：请在 apps/editor/.env.local 配好 VITE_SUPABASE_ACCESS_TOKEN 再看统计",
      },
    };
  }
  const doFetch = deps.fetch ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  let response: Response;
  try {
    response = await doFetch(`${config.url.replace(/\/+$/, "")}${ENDPOINT}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        apikey: config.anonKey,
        authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify(deps.days == null ? { token } : { token, days: deps.days }),
    });
  } catch (error) {
    return { ok: false, error: { code: "NETWORK", message: "统计服务不可达", cause: error } };
  }
  if (response.status === 401) {
    await response.text();
    return { ok: false, error: { code: "UNAUTHORIZED", message: "访问令牌已失效，请重新配置后再看统计" } };
  }
  if (response.status === 404) {
    await response.text();
    return { ok: false, error: { code: "NOT_FOUND", message: "这条分享不存在，或不属于当前账号" } };
  }
  if (!response.ok) {
    await response.text();
    return { ok: false, error: { code: "UNKNOWN", message: `统计服务返回 HTTP ${String(response.status)}` } };
  }
  const parsed = parseStats(await response.json());
  if (parsed === null) {
    return { ok: false, error: { code: "VALIDATION", message: "统计服务返回的结构不认识" } };
  }
  return { ok: true, data: parsed };
}
