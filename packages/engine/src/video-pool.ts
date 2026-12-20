/**
 * VideoPool：视频元素池与预载（CHG-036 / T21）。
 *
 * 一条不变量统摄全局——**画面由时间唯一决定**。同一个 `t`、同一份层清单，
 * 必须得到同一帧。所以池不负责"播放"，只负责"把若干解码器摆到 t 对应的位置，
 * 并在不该动的时候绝不动"（每次 seek 都会掉帧）。
 *
 * 本文件是纯逻辑：不引用任何浏览器对象，时间只经 `deps.now()` 取（与 T10/D5 同纪律）。
 * 真实的解码元素由宿主经 `deps.createVideo(ctx)` 注入（CHG-037 D6：工厂带上下文），
 * DOM 适配在 renderer 包（video-adapter）。
 * 门禁 B10 会 grep 本文件，确保这些敏感字面量一次都不出现（连注释都不许）。
 */

/** 池能驱动的最小视频表面；适配器实现它，测试里是 fake。 */
export interface VideoLike {
  src: string;
  /** 2 = HAVE_CURRENT_DATA，可画。 */
  readonly readyState: number;
  /** 媒体总时长（毫秒）；NaN / Infinity 由池按 0 处理。 */
  readonly durationMs: number;
  /** 当前解码位置（毫秒）；适配器负责与底层秒值互转。 */
  currentTimeMs: number;
  paused: boolean;
  /** 允许返回 void 或 Promise，池不 await。 */
  play(): void;
  pause(): void;
  /** pause → 清 src → 重新 load，释放解码器。少一步就不释放。 */
  dispose(): void;
  /** 绑定事件，返回解绑函数。 */
  on(event: "loadeddata" | "seeked" | "error", fn: () => void): () => void;
}

/**
 * 池新建一个解码器时传给工厂的上下文（CHG-037 D6）。
 * 池按 `(layerId, src)` 分配槽位，所以工厂拿得到的就是这个键——
 * 它据此去接管画面里对应的那个元素，而不是闭眼 `new` 出一个游离节点。
 */
export interface VideoCreateContext {
  readonly layerId: string;
  readonly src: string;
}

export interface VideoPoolDeps {
  /**
   * 建一个绑定到该 (layerId, src) 的视频表面；适配器按 ctx.layerId 接管已有元素。
   * 返回 null = 该层本帧没有可用元素（CHG-037 D7：未登记该 layerId 且宿主不自建），
   * 池据此把该层判为本帧不可用：不占槽位、不牺牲在用槽位、下一帧再试。
   */
  createVideo(ctx: VideoCreateContext): VideoLike | null;
  /** 唯一时间源；池内部任何"现在"都走它。 */
  now(): number;
}

export interface VideoPoolLimits {
  maxDecoders?: number;
  seekToleranceMs?: number;
  prefetchAheadMs?: number;
  /**
   * 导出模式（CHG-040）。默认 false = 播放语义。
   *
   * true 时两条语义一起换掉：
   * - **每帧必 seek**：目标媒体时间与当前位置只要不相等就 seek，不看 `seekToleranceMs`。
   *   那个容差是为播放防抖设计的（CHG-036 D5），导出用它就是“够近了就不动”，
   *   交出去的其实是上一帧的画面。
   * - **不以漂移判可画**：`frameFor` 只认 `seeked` 已确认（无 pending seek）且
   *   `readyState >= 2`。浏览器 seek 落点常落在相邻帧时间戳上，按漂移判会永远判不可画。
   *
   * 越界（目标不在 [0, 时长]）仍然判不可画——那是 CHG-036 D3 的显式空白，不是降级。
   */
  exportMode?: boolean;
}

/** 一帧里某个 video 层的输入。池不认识 doc，只认这些值（§11.4）。 */
export interface VideoLayer {
  readonly layerId: string;
  readonly src: string;
  /** 该层在时间轴上的起点（由调用方给，不从 doc 推）。 */
  readonly layerStartMs: number;
  /** 素材内起播偏移（毫秒）。 */
  readonly mediaOffsetMs: number;
  /** playbackRate，可浮点。 */
  readonly rate: number;
  /**
   * 素材内终点（毫秒，**不含**）。缺席 = 不设素材内上界，只受素材时长约束。
   *
   * 由文档的 `mediaOut` 换算而来（E-04）。它与"素材时长"是同一类东西——都是
   * 目标媒体时间的天花板——所以按同一语义处理：越界即**判不可画**，绝不回退到
   * 上一帧，也绝不 clamp 到边界帧。区别只在于时长要到 `frameFor` 才知道（元素
   * 加载完才有 `durationMs`），而 `mediaEndMs` 在 `plan` 时就有，于是前半段
   * 在 `computeMediaTimeMs` 判掉，省一次无用的 seek。
   */
  readonly mediaEndMs?: number;
  /** 叠放序，分配只按它从高到低取（§4.1）。 */
  readonly zIndex: number;
}

/** plan 为每层算出的结果。 */
export interface PlannedLayer {
  readonly layerId: string;
  readonly src: string;
  readonly zIndex: number;
  /**
   * 目标媒体时间（整数毫秒）。为 null 表示"本帧该层不可画"：
   * 下界越界（raw < 0）与素材内终点越界（`mediaEndMs`）在此就判掉；素材时长这个
   * 上界要等拿到元素才知道，留到 frameFor。
   */
  readonly targetMediaTimeMs: number | null;
  /** 是否分到解码器（false = 被挤掉，frameFor 恒 null）。 */
  readonly assigned: boolean;
}

export interface FramePlan {
  readonly tMs: number;
  readonly layers: readonly PlannedLayer[];
  /** 本帧可见但被 4 路上限挤掉的层数（不抛错，仅计数）。 */
  readonly overflow: number;
  /** 宿主本帧的播放态；apply() 据此对齐每个槽位的 play/pause（CHG-036 §11.3）。 */
  readonly playing: boolean;
}

/** plan 的可选项。`playing` 由宿主给（池自己不知道时间轴是否在跑）。 */
export interface VideoPlanOptions {
  readonly playing: boolean;
}

export interface VideoPoolCounters {
  decoders: number;
  created: number;
  disposed: number;
  seeks: number;
  droppedFrames: number;
  overflow: number;
}

export interface VideoPool {
  plan(tMs: number, layers: readonly VideoLayer[], opts?: VideoPlanOptions): FramePlan;
  apply(plan: FramePlan): void;
  frameFor(layerId: string): VideoLike | null;
  prefetch(tMs: number, layers: readonly VideoLayer[]): number;
  reset(): void;
  counters(): VideoPoolCounters;
  limits(): Required<VideoPoolLimits>;
  destroy(): void;
}

const DEFAULT_MAX_DECODERS = 4;
const DEFAULT_SEEK_TOLERANCE_MS = 66;
const DEFAULT_PREFETCH_AHEAD_MS = 500;

type SlotState = "idle" | "loading" | "ready" | "seeking" | "errored";

interface Slot {
  readonly layerId: string;
  readonly src: string;
  readonly video: VideoLike;
  state: SlotState;
  /** 最近一次被 plan 分配到的帧序号，用于淘汰"最久未见"。 */
  lastSeen: number;
  /** 上一次算出的目标媒体时间（frameFor 用它判暂停态容差与上界）。 */
  targetMediaTimeMs: number | null;
  /** 每次 seek 自增；seeked 回调比对不相等即丢弃（防乱序画旧帧）。 */
  seq: number;
  /** 是否有 seek 尚未收到确认（有则 frameFor 返 null）。 */
  pendingSeek: boolean;
  readonly unbinds: Array<() => void>;
}

/** 解码器绑定键：跟 (src, 层)，同 src 不同层各占一路（§4.2）。 */
function slotKey(layerId: string, src: string): string {
  return `${layerId}\u0000${src}`;
}

/**
 * 唯一时间公式（§3.2）。越下界或越过素材内终点（E-04 的 out 点）返回 null；
 * round 成整数毫秒。
 *
 * 为什么 out 点在这里判而不是留给 `frameFor`：`frameFor` 的上界要用 `durationMs`，
 * 那是加载后才知道的；`mediaEndMs` 是作者写的，plan 时就有。早判一步可以少一次
 * "seek 到出界位置 → 等 seeked → 再判不可画"的往返，更重要的是导出模式下每帧都
 * 硬 seek，越界目标会让那一帧白等一次 seek 才落空。
 */
function computeMediaTimeMs(layer: VideoLayer, tMs: number): number | null {
  const raw = layer.mediaOffsetMs + (tMs - layer.layerStartMs) * layer.rate;
  if (!Number.isFinite(raw) || raw < 0) return null;
  const end = layer.mediaEndMs;
  if (end !== undefined && Number.isFinite(end) && raw >= end) return null;
  return Math.round(raw);
}

export class PoolDestroyedError extends Error {
  override readonly name = "PoolDestroyedError";
  constructor() {
    super("POOL_DESTROYED");
  }
}

export function createVideoPool(deps: VideoPoolDeps, overrides?: VideoPoolLimits): VideoPool {
  const maxDecoders = overrides?.maxDecoders ?? DEFAULT_MAX_DECODERS;
  const seekToleranceMs = overrides?.seekToleranceMs ?? DEFAULT_SEEK_TOLERANCE_MS;
  const prefetchAheadMs = overrides?.prefetchAheadMs ?? DEFAULT_PREFETCH_AHEAD_MS;
  const exportMode = overrides?.exportMode ?? false;

  const slots = new Map<string, Slot>();
  const counters = {
    created: 0,
    disposed: 0,
    seeks: 0,
    droppedFrames: 0,
  };
  /** 每 apply/prefetch 递增，给 slot.lastSeen 赋一个单调序号做 LRU。 */
  let frameTick = 0;
  let lastOverflow = 0;
  let destroyed = false;

  function assertAlive(): void {
    if (destroyed) throw new PoolDestroyedError();
  }

  /** 释放一个槽位：先解绑全部监听，再 dispose 底层元素。 */
  function releaseSlot(slot: Slot): void {
    for (const off of slot.unbinds) off();
    slot.unbinds.length = 0;
    slot.video.dispose();
    counters.disposed += 1;
  }

  /**
   * 造一个绑定到 (layerId, src) 的槽位并挂事件。
   * 工厂返回 null（CHG-037 D7）时不建槽位、不绑元素，直接返回 null。
   */
  function makeSlot(layerId: string, src: string): Slot | null {
    const video = deps.createVideo({ layerId, src });
    if (video === null) return null;
    video.src = src;
    const slot: Slot = {
      layerId,
      src,
      video,
      state: "loading",
      lastSeen: frameTick,
      targetMediaTimeMs: null,
      seq: 0,
      pendingSeek: false,
      unbinds: [],
    };
    counters.created += 1;

    slot.unbinds.push(
      video.on("loadeddata", () => {
        if (slot.state === "errored") return;
        // 元数据/首帧就绪，但仍在等 seek 时不覆盖 seeking。
        if (slot.state !== "seeking") slot.state = "ready";
      }),
    );
    slot.unbinds.push(
      video.on("error", () => {
        slot.state = "errored";
        slot.pendingSeek = false;
      }),
    );
    return slot;
  }

  /** 在满载时挑一个淘汰对象：优先非本次需要的、lastSeen 最小者。找不到返回 null。 */
  function pickEvictionVictim(keepKeys: ReadonlySet<string>): Slot | null {
    let victim: Slot | null = null;
    for (const [key, slot] of slots) {
      if (keepKeys.has(key)) continue;
      if (victim === null || slot.lastSeen < victim.lastSeen) victim = slot;
    }
    return victim;
  }

  /**
   * 确保 (layerId, src) 有槽位；满载则淘汰一个。返回既有或新建的 slot，
   * 若连淘汰都腾不出（全是本帧需要的）返回 null（该帧不占位）。
   */
  function ensureSlot(layerId: string, src: string, keepKeys: ReadonlySet<string>): Slot | null {
    const key = slotKey(layerId, src);
    const existing = slots.get(key);
    if (existing !== undefined) {
      existing.lastSeen = frameTick;
      return existing;
    }
    // 先建后淘汰：工厂返回 null（D7）时，绝不为它白白牺牲一个在用的槽位。
    // 代价是同一 tick 内瞬时多持有 1 个元素、随后立刻淘汰归还；slots.size 始终 ≤ maxDecoders。
    const slot = makeSlot(layerId, src);
    if (slot === null) return null;
    if (slots.size >= maxDecoders) {
      const victim = pickEvictionVictim(keepKeys);
      if (victim === null) {
        releaseSlot(slot); // 腾不出位（不应发生）：把刚建的还回去，不留游离元素
        return null;
      }
      slots.delete(slotKey(victim.layerId, victim.src));
      releaseSlot(victim);
    }
    slots.set(key, slot);
    return slot;
  }

  /** 发起一次 seek：自增 seq 做令牌，pendingSeek 挡住 frameFor。 */
  function seekSlot(slot: Slot, targetMs: number): void {
    slot.seq += 1;
    const token = slot.seq;
    slot.pendingSeek = true;
    slot.state = "seeking";
    slot.video.currentTimeMs = targetMs;
    counters.seeks += 1;

    // 每次 seek 挂一个一次性 seeked 监听，比对令牌：不相等 = 乱序旧 seeked，丢弃。
    let off: (() => void) | null = null;
    off = slot.video.on("seeked", () => {
      if (off !== null) off();
      if (token !== slot.seq) return; // 已有更新的 seek 在飞，旧回调不改状态
      slot.pendingSeek = false;
      if (slot.state !== "errored") slot.state = "ready";
    });
  }

  /** 对某已分配层做同步：seek / 放手（§4.3）。 */
  function syncSlot(slot: Slot, targetMs: number): void {
    slot.targetMediaTimeMs = targetMs;
    const drift = targetMs - slot.video.currentTimeMs;
    if (drift === 0) return;
    // 导出模式不看容差：非零漂移一律 seek（CHG-040）。
    if (exportMode || Math.abs(drift) > seekToleranceMs) {
      seekSlot(slot, targetMs);
      return;
    }
    // 容差内不 seek；播放/暂停态由 alignPlayback 单独对齐（§11.3），这里不碰 currentTime。
  }

  /**
   * 对齐播放态（§11.3）：只在跃变时调一次，绝不每帧调。
   * playing 且元素暂停 → play()；!playing 且元素在放 → pause()。
   * 元素不 play，漂移会每帧累积（4 帧破 66ms 容差→一秒 seek ~15 次，画面卡顿）。
   */
  function alignPlayback(slot: Slot, playing: boolean): void {
    if (playing) {
      if (slot.video.paused) slot.video.play();
    } else if (!slot.video.paused) {
      slot.video.pause();
    }
  }

  function plan(tMs: number, layers: readonly VideoLayer[], opts?: VideoPlanOptions): FramePlan {
    assertAlive();
    const playing = opts?.playing ?? false;
    // 分配只用一条规则：按 zIndex 从高到低取前 maxDecoders（§4.1）。
    // 相同 zIndex 用输入序做次级键，保证纯函数可复现。
    const ordered = layers
      .map((layer, index) => ({ layer, index }))
      .sort((a, b) => b.layer.zIndex - a.layer.zIndex || a.index - b.index);

    const planned: PlannedLayer[] = [];
    let overflow = 0;
    ordered.forEach(({ layer }, rank) => {
      const assigned = rank < maxDecoders;
      if (!assigned) overflow += 1;
      planned.push({
        layerId: layer.layerId,
        src: layer.src,
        zIndex: layer.zIndex,
        targetMediaTimeMs: computeMediaTimeMs(layer, tMs),
        assigned,
      });
    });

    return {
      tMs,
      // 回到文档输入顺序输出，避免调用方依赖 plan 的内部排序。
      layers: planned.sort((a, b) => layers.findIndex((l) => l.layerId === a.layerId) - layers.findIndex((l) => l.layerId === b.layerId)),
      overflow,
      playing,
    };
  }

  function apply(framePlan: FramePlan): void {
    assertAlive();
    frameTick += 1;
    lastOverflow = framePlan.overflow;

    const needed = framePlan.layers.filter((l) => l.assigned && l.targetMediaTimeMs !== null);
    const keepKeys = new Set(needed.map((l) => slotKey(l.layerId, l.src)));

    for (const layer of needed) {
      const slot = ensureSlot(layer.layerId, layer.src, keepKeys);
      if (slot === null) {
        // 该层本帧拿不到槽位（工厂返回 null 或腾不出位）：按（层×帧）只计一次；
        // frameFor 不再计数，避免同一帧双计。
        counters.droppedFrames += 1;
        continue;
      }
      syncSlot(slot, layer.targetMediaTimeMs as number);
      alignPlayback(slot, framePlan.playing);
    }

    /**
     * 本帧没进 `needed` 的槽位一律作废（E-04 逼出来的）。
     *
     * 之前 `apply` 只处理"本帧有目标"的层，槽位里留着上一帧的 `targetMediaTimeMs`，
     * 于是 `frameFor` 照旧把那个位置判可画。对"层被删 / 被时间区间挡掉"这类情形，
     * 槽位很快会在下一次 LRU 淘汰里消失，看不出来；但素材内终点不同：层还在、
     * 只是**越过 out 点**，plan 给 null，槽位却停在最后一帧上，画面就卡死不动了。
     * 那正是 §4.4「绝不返回旧帧」要防的事。
     *
     * 只置 `targetMediaTimeMs = null`、不 dispose：解码器留着仍有用（作者把 in/out
     * 调宽再播时不必重新加载），淘汰依然只由路数上限与 LRU 决定。
     */
    for (const slot of slots.values()) {
      if (!keepKeys.has(slotKey(slot.layerId, slot.src))) slot.targetMediaTimeMs = null;
    }
  }

  function frameFor(layerId: string): VideoLike | null {
    assertAlive();
    // 找该层当前占用的槽位（可能因 src 变化有多个，取 lastSeen 最新的）。
    let slot: Slot | null = null;
    for (const candidate of slots.values()) {
      if (candidate.layerId !== layerId) continue;
      if (slot === null || candidate.lastSeen > slot.lastSeen) slot = candidate;
    }
    if (slot === null) {
      // 不计数：droppedFrames 只在 apply 里按（层×帧）计一次。
      return null;
    }

    const target = slot.targetMediaTimeMs;
    const duration = Number.isFinite(slot.video.durationMs) ? slot.video.durationMs : 0;

    // 上界/时长判定（plan 拿不到时长，留在这里）：目标越 [0, duration] 不 clamp，判不可画。
    const outOfBounds =
      target === null || (duration > 0 && target > duration) || duration <= 0;

    // 三条件同时成立才可画（§4.4）：readyState≥2 + 无 pending seek +（暂停态误差≤容差）。
    const ready = slot.video.readyState >= 2;
    const noPending = !slot.pendingSeek;
    // 导出模式（CHG-040）去掉漂移这一条：以 seeked 已确认 + readyState 为准。
    const pausedOk =
      exportMode ||
      slot.video.paused === false ||
      (target !== null && Math.abs(target - slot.video.currentTimeMs) <= seekToleranceMs);

    if (slot.state === "errored" || outOfBounds || !ready || !noPending || !pausedOk) {
      // 不计数：frameFor 只回答"能不能画"，计数权在 apply（避免同帧双计）。
      return null;
    }
    return slot.video;
  }

  function prefetch(tMs: number, layers: readonly VideoLayer[]): number {
    assertAlive();
    frameTick += 1;
    // 未来窗口内、本帧尚未占用的层，按 |mediaTime - t| 最小优先，只装 src 到 readyState≥1，不 seek。
    const candidates = layers
      .map((layer) => ({ layer, media: computeMediaTimeMs(layer, tMs + prefetchAheadMs) }))
      .filter((x) => x.media !== null && !slots.has(slotKey(x.layer.layerId, x.layer.src)))
      .sort((a, b) => Math.abs((a.media as number) - tMs) - Math.abs((b.media as number) - tMs));

    let loaded = 0;
    for (const { layer } of candidates) {
      if (slots.size >= maxDecoders) break; // 预载也算进 maxDecoders（§4.5）
      const slot = makeSlot(layer.layerId, layer.src);
      // D7：预载的多是"未来场景"的层，画面元素还没挂载；未登记且不自建时跳过，
      // 不占位、不计 loaded —— 这正是"预载造成的游离"的入口。
      if (slot === null) continue;
      slot.targetMediaTimeMs = null; // 预载不 seek
      slots.set(slotKey(layer.layerId, layer.src), slot);
      loaded += 1;
    }
    return loaded;
  }

  function reset(): void {
    assertAlive();
    for (const slot of slots.values()) releaseSlot(slot);
    slots.clear();
    lastOverflow = 0;
  }

  function countersView(): VideoPoolCounters {
    assertAlive();
    return {
      decoders: slots.size,
      created: counters.created,
      disposed: counters.disposed,
      seeks: counters.seeks,
      droppedFrames: counters.droppedFrames,
      overflow: lastOverflow,
    };
  }

  function limits(): Required<VideoPoolLimits> {
    return { maxDecoders, seekToleranceMs, prefetchAheadMs, exportMode };
  }

  function destroy(): void {
    if (destroyed) return; // 幂等：第二次不抛（B9）
    for (const slot of slots.values()) releaseSlot(slot);
    slots.clear();
    destroyed = true;
  }

  return { plan, apply, frameFor, prefetch, reset, counters: countersView, limits, destroy };
}
