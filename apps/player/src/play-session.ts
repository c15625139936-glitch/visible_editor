/**
 * `P-08` 播放会话上报。
 *
 * 口径（与 `0010_share_play_sessions.sql` 一致）：
 * ① **一行 = 一个会话**，不是一次请求：进入时 `share-play-start` 开一行，离开时
 *    `share-play-end` 补齐「看了多久 / 最远到第几幕 / 是否看完」。
 * ② **不做设备指纹**：会话 id 由服务端生成，这里只持有它。
 * ③ **只算前台时间**：标签页切到后台时浏览器会掐定时器，按墙钟算会把
 *    后台挂着的时间也算成"在看"；所以只在 `visibilityState === "visible"` 时累加。
 * ④ **切到后台 ≠ 离开**：隐藏只是暂停计时，会话到 `pagehide`（真关/真跳走）才结束。
 *    早先版本在 `hidden` 就发 end，结果是"看一眼→切去终端→回来看完"被切成两条会话，
 *    播放次数直接虚高；而播放次数是作者唯一会拿去判断的数字，不能按焦点切换切段。
 *
 * 三条实现约束，都是踩过的坑的形状：
 * - **上报失败绝不能影响播放**：所有请求都 `.catch()` 吞掉，函数返回的句柄永远可用。
 * - **开始时可能还没开始就离开**：`start()` 在飞的时候调用 `stop()`，要等它回来再补 end，
 *   否则会漏掉一次上报（一次快速刷新就是这样）。
 * - **end 只发一次**：`pagehide` 与 `visibilitychange` 都可能触发，重复发没有意义
 *   （服务端虽然幂等，但没必要多打一次网络）。
 * - **不赌卸载请求**：跨域带 `apikey`/`authorization` 是"非简单请求"，预检在 `pagehide`
 *   那一刻经常来不及完成，真机第一次验收就是整条 end 都没到（`ended_at_ms` 空、
 *   `watched_ms` 0）。所以每次心跳（5s）都发一次 `final: false` 的进度落库，
 *   `pagehide` 那次只是把 `ended_at_ms` 封上——最坏情况数据只差 5s。
 */

export interface PlaySessionConfig {
  /** Supabase 项目地址（例如 `http://127.0.0.1:54321`） */
  readonly url: string;
  /** 公开 anon key：Edge Function 网关校验 API key 用，不是密钥 */
  readonly anonKey: string;
  /** 分享令牌（`?s=`）或公开页 slug（`?p=`）二者之一 */
  readonly credential: { readonly token: string } | { readonly slug: string };
}

/** 注入点：测试里换成假的，生产里就是全局 fetch / document */
export interface PlaySessionDeps {
  readonly fetch?: typeof fetch;
  readonly doc?: Pick<Document, "visibilityState" | "addEventListener" | "removeEventListener">;
  readonly now?: () => number;
}

export interface PlaySession {
  /** 播到某一幕（0 基）。第一幕也要报，否则 `max_scene` 会停在 0 分不清"没报过" */
  readonly visit: (sceneIndex: number, sceneCount: number) => void;
  /** 看到结尾。与 `visit` 独立：最后一幕播完才算看完，跳到最后一幕不算 */
  readonly finish: () => void;
  /** 页面要走了：补一次 end。重复调用只发一次 */
  readonly stop: () => void;
  /** 会话 id（开始成功后才有；测试与诊断用） */
  readonly sessionId: () => string | null;
}

const ENDPOINT_START = "/functions/v1/share-play-start";
const ENDPOINT_END = "/functions/v1/share-play-end";
/** 心跳：每 5s 累加一次前台时长并落库 */
const HEARTBEAT_MS = 5_000;
/**
 * 首次落库比心跳早：短作品最常见的真实行为是"打开看两眼就关"，
 * 若第一次落库要等 5s，这种观看在库里是 0——"播放次数 1、平均 0.0s"，
 * 作者会以为统计坏了。2s 够短，又不至于每次都多打一次请求。
 */
const FIRST_CHECKPOINT_MS = 2_000;

export function startPlaySession(config: PlaySessionConfig, deps: PlaySessionDeps = {}): PlaySession {
  const doFetch = deps.fetch ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  const doc = deps.doc ?? (typeof document === "undefined" ? null : document);
  const now = deps.now ?? (() => Date.now());

  let sessionId: string | null = null;
  let startPending: Promise<string | null> | null = null;
  let maxScene = 0;
  let sceneCount = 0;
  let finished = false;
  let stopped = false;
  /** 前台累计毫秒 */
  let watchedMs = 0;
  let lastTickMs = now();
  /**
   * 上一次采样时的可见性。**必须先记状态再累加**：`visibilitychange` 触发时
   * `visibilityState` 已经是 `hidden`，直接按当前状态判断会把这最后一段前台时间整段丢掉。
   */
  let lastVisible = doc === null || doc.visibilityState === "visible";
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  let firstCheckpoint: ReturnType<typeof setTimeout> | null = null;
  /** 已经封口（发过 final end）了吗 */
  let endSent = false;

  const headers = (): Record<string, string> => ({
    "content-type": "application/json",
    apikey: config.anonKey,
    authorization: `Bearer ${config.anonKey}`,
  });

  const tick = (): void => {
    const current = now();
    if (lastVisible) watchedMs += Math.max(0, current - lastTickMs);
    lastTickMs = current;
    lastVisible = doc === null || doc.visibilityState === "visible";
  };

  const post = (path: string, body: unknown, keepalive: boolean): Promise<Response> =>
    doFetch(`${config.url.replace(/\/+$/, "")}${path}`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify(body),
      keepalive,
    });

  const begin = async (): Promise<string | null> => {
    try {
      const response = await post(ENDPOINT_START, config.credential, false);
      if (!response.ok) return null;
      const body = (await response.json()) as { sessionId?: unknown };
      return typeof body.sessionId === "string" ? body.sessionId : null;
    } catch {
      // 统计失败不影响播放：一个播放器不该因为埋点掉线就打不开作品
      return null;
    }
  };

  startPending = begin();
  void startPending.then((id) => {
    sessionId = id;
    // 开始还没回来就已经 stop 了：立刻补一次 end，否则这次观看会永久留在"未结束"
    if (stopped && id !== null) sendEnd();
  });

  /** 上报一次进度。`final === false` 是心跳：只更新时长/场景，不封口。 */
  const sendProgress = (final: boolean): void => {
    if (sessionId === null || endSent) return;
    if (final) endSent = true;
    tick();
    const body = {
      sessionId,
      watchedMs: Math.round(watchedMs),
      maxScene,
      sceneCount,
      finished,
      final,
    };
    // 封口那次走卸载路径，`keepalive` 是唯一能保证请求发出去的东西（fetch 会被取消）；
    // 心跳在页面还活着时发，不需要 keepalive。
    void post(ENDPOINT_END, body, final).catch(() => undefined);
  };
  const sendEnd = (): void => {
    sendProgress(true);
  };

  const flush = (): void => {
    if (stopped) {
      // 已经停过：解锁 endSent 让 `stop()` 的幂等语义成立（第二次调用什么都不做）
      return;
    }
    stopped = true;
    if (heartbeat !== null) clearInterval(heartbeat);
    if (firstCheckpoint !== null) clearTimeout(firstCheckpoint);
    if (doc !== null) {
      doc.removeEventListener("visibilitychange", onVisibility);
      doc.removeEventListener("pagehide", onPageHide);
    }
    tick();
    sendEnd();
  };

  // 可见性变化只做一次采样：`tick()` 先把这一段前台时间结掉，再按新状态决定之后是否继续累加。
  // 不发 end——切后台不是离开，见文件头 ④。
  const onVisibility = (): void => {
    tick();
  };
  const onPageHide = (): void => {
    flush();
  };

  if (doc !== null) {
    doc.addEventListener("visibilitychange", onVisibility);
    doc.addEventListener("pagehide", onPageHide);
  }
  firstCheckpoint = setTimeout(() => {
    tick();
    sendProgress(false);
  }, FIRST_CHECKPOINT_MS);
  heartbeat = setInterval(() => {
    tick();
    // 心跳落库：卸载那次请求丢了也不至于把整段观看丢掉
    sendProgress(false);
  }, HEARTBEAT_MS);

  return {
    visit: (sceneIndex: number, total: number): void => {
      maxScene = Math.max(maxScene, Math.max(0, Math.floor(sceneIndex)));
      sceneCount = Math.max(sceneCount, Math.max(0, Math.floor(total)));
    },
    finish: (): void => {
      finished = true;
    },
    stop: flush,
    sessionId: () => sessionId,
  };
}
