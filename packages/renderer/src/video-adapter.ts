/**
 * DOM 视频适配器（T21 · §3.3）。
 *
 * engine 侧的池只认 `VideoLike`（`@repo/engine` 的 video-pool）。为守住
 * "renderer 不在运行时依赖 engine" 这条边界（见 index.ts 与 SceneRenderer 里
 * "结构一致、刻意不 import" 的先例），本文件自带一份结构等价的返回类型，
 * 由同时依赖 engine 与 renderer 的宿主在装配处做鸭子类型对齐：
 *   const host = createVideoAdapterHost();
 *   createVideoPool({ createVideo: host.createVideo, now })
 * 池新建槽位时带 ctx = { layerId, src }（CHG-037 D6）；host.createVideo 据此从唯一账本
 * 接管画面元素。未命中时默认**不自建**、返回 null 并计 missed（CHG-037 D7）——
 * 预载装的是未来场景的层，必然未挂载，一律自建会把游离元素绑进槽位，双元素问题复发。
 *
 * 适配器只做四件事：接管已有元素（可选）、currentTime 秒↔毫秒、事件包成解绑函数、
 * dispose 按归属分语义。**自建**元素才 pause → removeAttribute("src") → load()
 * （少了 load()，旧解码器在 Chrome 上不释放）；**宿主传入**的元素只解绑事件，
 * 绝不清空别人的 src（CHG-037 D4）。归属在构造时锁定，不靠调用方传 disposed 标志——
 * 池只会调无参的 `dispose()`，把 owned 关进闭包才不会误清宿主元素。
 */

/**
 * 与 `@repo/engine` 的 `VideoLike` 结构一致，**刻意不 import**（守运行时依赖方向）。
 * 宿主装配处把本类型对象交给 `createVideoPool` 时，靠 TS 鸭子类型对齐 engine 的 `VideoLike`。
 */
export interface VideoLikeAdapter {
  src: string;
  readonly readyState: number;
  readonly durationMs: number;
  currentTimeMs: number;
  paused: boolean;
  play(): void;
  pause(): void;
  dispose(): void;
  on(event: "loadeddata" | "seeked" | "error", fn: () => void): () => void;
  /** 额外的底层节点：宿主需把它挂进文档，导出/探针需对它 drawImage。不在 engine 的 `VideoLike` 里，但结构上多余成员不影响赋值。 */
  readonly element: HTMLVideoElement;
}

/**
 * 建一个受池驱动的视频适配器，返回结构等价的 `VideoLike`。
 *
 * 传入 `existing`（画面里那个 renderer 渲染出的真实 `<video>`）时**不新建元素**，
 * 直接接管它：这是 CHG-037 D1「画面里的元素与池 seek 的元素是同一个对象」的落点。
 * 不传时才 `document.createElement` 并按池的需要设默认属性。
 */
export function createDomVideo(existing?: HTMLVideoElement): VideoLikeAdapter {
  const owned = existing === undefined;
  const el = existing ?? document.createElement("video");
  if (owned) {
    el.muted = true;
    el.playsInline = true;
    el.preload = "auto";
  }
  // 记录自己挂上去的监听，dispose 时统一解绑（宿主元素也要清干净我们加的东西）。
  const bound: Array<() => void> = [];

  return {
    element: el,
    get src(): string {
      return el.src;
    },
    set src(value: string) {
      el.setAttribute("src", value);
    },
    get readyState(): number {
      return el.readyState;
    },
    // duration 可能为 NaN/Infinity（未就绪）：交给池按 0 处理，适配器不兜。
    get durationMs(): number {
      return el.duration * 1000;
    },
    get currentTimeMs(): number {
      return el.currentTime * 1000;
    },
    set currentTimeMs(value: number) {
      el.currentTime = value / 1000;
    },
    get paused(): boolean {
      return el.paused;
    },
    set paused(value: boolean) {
      if (value) el.pause();
      else el.play().catch(() => undefined); // 自动播放策略可能拒绝，交给宿主下一帧重试
    },
    play(): void {
      el.play().catch(() => undefined);
    },
    pause(): void {
      el.pause();
    },
    dispose(): void {
      // 我们自己加的事件，无论归属都要解绑。
      for (const off of bound.splice(0)) off();
      // 归属语义分离（CHG-037 D4）：只有自建元素才拆除；宿主元素原样归还。
      if (!owned) return;
      el.pause();
      el.removeAttribute("src");
      el.load(); // 关键：不 load() 就不释放解码器
    },
    on(event, fn): () => void {
      el.addEventListener(event, fn);
      const off = (): void => el.removeEventListener(event, fn);
      bound.push(off);
      return off;
    },
  };
}

/**
 * 池新建解码器时给的上下文。与 `@repo/engine` 的 `VideoCreateContext` 结构一致，
 * **刻意不 import**（守运行时依赖方向），靠宿主装配处鸭子类型对齐。
 */
export interface VideoCreateContext {
  readonly layerId: string;
  readonly src: string;
}

/** 适配器侧的可见计数：把"多出一个游离元素"与"时序错了"都变成可断言的数字，不静默。 */
export interface VideoAdapterCounters {
  /** 仅 allowSelfBuild 时自建的游离元素数；预览路径应恒为 0。 */
  selfBuilt: number;
  /** 未命中登记且未允许自建 → 返回 null 的次数。预览路径必须趋近 0，大于 0 即时序错。 */
  missed: number;
}

export interface VideoAdapterHostOptions {
  /**
   * 默认 false：未命中 `ctx.layerId` 返回 null（CHG-037 D7）。
   * 只有导出/离屏（T32）显式传 true 才自建并计 `selfBuilt`。
   */
  allowSelfBuild?: boolean;
}

/**
 * 宿主装配用的 DOM 适配器工厂（CHG-037 D1 / D6 / D7）。
 * 唯一的 `layerId → 画面元素` 账本；宿主不得再维护第二张映射表去配对。
 */
export interface VideoAdapterHost {
  /**
   * 直接当作 `createVideoPool` 的 `deps.createVideo`。
   * 命中登记节点 → 接管（owned=false，dispose 不清宿主 src）；
   * 未命中 → 默认返回 null 并计 `missed`；仅 `allowSelfBuild` 时自建并计 `selfBuilt`。
   */
  createVideo(ctx: VideoCreateContext): VideoLikeAdapter | null;
  /**
   * 登记/撤销画面节点；`el` 为 null（卸载）时删除该 layerId。
   *
   * 装配纪律（写进 T30 派发书）：`onVideoElement` 交的 `element.id` 必须与池后面传的
   * `VideoLayer.layerId` 是**同一个字符串**，装配处不得做任何变换（trim / 转型 / 拼前缀都算）——
   * 账本按原样字符串精确匹配。
   */
  register(layerId: string, el: HTMLVideoElement | null): void;
  counters(): VideoAdapterCounters;
}

export function createVideoAdapterHost(opts?: VideoAdapterHostOptions): VideoAdapterHost {
  const byLayer = new Map<string, HTMLVideoElement>();
  const allowSelfBuild = opts?.allowSelfBuild ?? false;
  let selfBuilt = 0;
  let missed = 0;
  return {
    createVideo(ctx) {
      const existing = byLayer.get(ctx.layerId);
      if (existing !== undefined) return createDomVideo(existing);
      if (!allowSelfBuild) {
        missed += 1;
        return null;
      }
      selfBuilt += 1;
      return createDomVideo();
    },
    register(layerId, el) {
      if (el === null) byLayer.delete(layerId);
      else byLayer.set(layerId, el);
    },
    counters() {
      return { selfBuilt, missed };
    },
  };
}

/*
 * ---------------------------------------------------------------------------
 * 池的鸭子类型（离屏导出 T32 阶段 A 用）
 *
 * 导出要"按 t 取视频层的帧"，而池在 engine 里、renderer 不能在运行时依赖 engine
 * （见本文件开头与 SceneRenderer"结构一致、刻意不 import"的先例）。所以这里自带
 * 一份结构等价的类型，由同时依赖 engine 与 renderer 的宿主在装配处对齐：
 *
 *   const adapterHost = createVideoAdapterHost({ allowSelfBuild: true });
 *   const pool = createVideoPool({ createVideo: adapterHost.createVideo, now });
 *
 * 两处刻意不写死：
 * - `frameFor` 返回 `unknown`：engine 的 `VideoLike` 不带 `element`，导出侧必须用
 *   `isPooledVideoSurface` 收窄成真 DOM 节点才能 drawImage，不靠 `as` 蒙混。
 * - 层清单不在这层推导：T21 D1「池不认识 doc，从 doc 读字段的念头归调用方」，
 *   CHG-016「媒体时间属 engine 的 L2 求值，renderer 自己用 timing.start 算违反 C3」。
 * ---------------------------------------------------------------------------
 */

/** 与 engine 的 `VideoLayer` 结构一致，刻意不 import。 */
export interface VideoLayerInput {
  readonly layerId: string;
  readonly src: string;
  /** 该层在**全局**时间轴上的起点（毫秒）。由调用方给，池与 renderer 都不从 doc 推。 */
  readonly layerStartMs: number;
  readonly mediaOffsetMs: number;
  readonly rate: number;
  /**
   * 素材内终点（毫秒，不含）。缺席 = 只受素材时长约束（E-04 的 out 点）。
   * 与 engine 的 `VideoLayer.mediaEndMs` 同义，由池在 `frameFor` 里与 duration 取小。
   */
  readonly mediaEndMs?: number;
  readonly zIndex: number;
}

/** 与 engine 的 `PlannedLayer` 结构一致，刻意不 import。 */
export interface PlannedVideoLayer {
  readonly layerId: string;
  readonly src: string;
  readonly zIndex: number;
  /** 目标媒体时间（整数毫秒）；null = 本帧该层不可画。 */
  readonly targetMediaTimeMs: number | null;
  /** 是否分到解码器（false = 被上限挤掉）。 */
  readonly assigned: boolean;
}

/** 与 engine 的 `FramePlan` 结构一致，刻意不 import。 */
export interface VideoFramePlan {
  readonly tMs: number;
  readonly layers: readonly PlannedVideoLayer[];
  readonly overflow: number;
  readonly playing: boolean;
}

/** 与 engine 的 `VideoPlanOptions` 结构一致，刻意不 import。 */
export interface VideoPlanOptionsLike {
  readonly playing: boolean;
}

/** 与 engine 的 `VideoPoolLimits` 结构一致，刻意不 import。 */
export interface VideoPoolLimitsLike {
  readonly maxDecoders?: number;
  readonly seekToleranceMs?: number;
  readonly prefetchAheadMs?: number;
  /**
   * 导出模式（CHG-040）：每帧必 seek、不以 currentTime 漂移判可画。
   * 导出路径由 renderToCanvas 强制打开，宿主不必传。
   */
  readonly exportMode?: boolean;
}

/** 与 engine 的 `VideoPoolDeps` 结构一致，刻意不 import；`createVideo` 收的是本文件的适配器。 */
export interface VideoPoolDepsLike {
  createVideo(ctx: VideoCreateContext): VideoLikeAdapter | null;
  now(): number;
}

/** 与 engine 的 `VideoPoolCounters` 结构一致，刻意不 import。 */
export interface VideoPoolCountersLike {
  readonly decoders: number;
  readonly created: number;
  readonly disposed: number;
  readonly seeks: number;
  readonly droppedFrames: number;
  readonly overflow: number;
}

/**
 * 导出侧用到的池表面（engine `VideoPool` 的子集）。宿主把 `createVideoPool` 的返回值
 * 交给它即可，结构上可赋值——`frameFor` 收窄成 `unknown` 正是为了让 engine 的
 * `VideoLike`（无 `element`）也能通过。
 */
export interface VideoPoolLike {
  plan(tMs: number, layers: readonly VideoLayerInput[], opts?: VideoPlanOptionsLike): VideoFramePlan;
  apply(plan: VideoFramePlan): void;
  /** 该层当前可画的表面；不可画返回 null（池绝不返回旧帧）。用 `isPooledVideoSurface` 收窄。 */
  frameFor(layerId: string): unknown;
  counters(): VideoPoolCountersLike;
  destroy(): void;
}

/** 池交回、导出要 `drawImage` 的表面：必须是真 DOM `<video>`。 */
export interface PooledVideoSurface {
  readonly element: HTMLVideoElement;
}

/**
 * 把 `frameFor` 的返回值收窄成可画表面。
 * 不用 `as`：engine 的 `VideoLike` 里没有 `element`，断言会把"池给了个假表面"
 * 变成运行时才炸的 drawImage 报错；这里在类型上就把它挡住。
 */
export function isPooledVideoSurface(value: unknown): value is PooledVideoSurface {
  return (
    typeof value === "object" &&
    value !== null &&
    "element" in value &&
    value.element instanceof HTMLVideoElement
  );
}
