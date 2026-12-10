/**
 * Web Audio 适配器（T22 · 派发书 §13.4 / CHG-038 D10）。
 *
 * 职责严格限定为两块：**纯翻译** 与 **state 判定**。
 * - 翻译：Mixer 的 `GainLike` / `SourceLike` 一对一映射到 Web Audio 的节点与参数自动化方法，
 *   毫秒一律除以 1000 换成秒；
 * - 判定：把宿主上下文的状态收敛成 Mixer 认的三态（running / suspended / closed）。
 * **不含任何排程逻辑**——什么时候排哪个 clip、淡入淡出多长、停源前衰减多久，
 * 全部是 `engine/src/audio.ts` 的事；适配器不缓存"下一个锚点"之类的第二份状态。
 *
 * 同一份适配器同时服务 Realtime 与 Offline：靠注入的 graph 工厂区分
 * （Realtime 传 `() => new AudioContext()`，导出/探针传 `() => new OfflineAudioContext(...)`），
 * 不为 Offline 单写第二套。
 *
 * 与 `@repo/engine` 的 `AudioGraphLike` / `GainLike` / `SourceLike` 结构一致，
 * **刻意不 import**（守"renderer 不在运行时依赖 engine"的边界，见 video-adapter.ts 的先例）；
 * 由同时依赖两边的宿主在装配处做鸭子类型对齐：
 *   const adapter = createAudioAdapter(() => ctx);
 *   createMixer({ audioNowMs: adapter.audioNowMs, createGraph: adapter.createGraph });
 *
 * **本轮未导出**：`renderer/src/index.ts` 不在本轮文件清单里，所以本文件不进 dist；
 * 探针直接 import 本文件的 TS 源码。**T32 接线时补导出**。
 *
 * `setGain` 按 Mixer 契约只会在建源那一刻出现一次（源尚未播放，写当前值不可闻），
 * 所以它直接写参数当前值、不排自动化事件；`rampTo` 才是唯一的自动化入口，
 * 且是**到达语义**——每段之前必须由 Mixer 补 hold 锚点（见 audio.ts 头注释）。
 */

/** 与 Web Audio 的 `AudioParam` 结构一致，只声明本适配器用到的两个成员。 */
export interface AudioParamLike {
  value: number;
  linearRampToValueAtTime(value: number, endTime: number): void;
}

export interface AudioNodeLike {
  connect(destination: AudioNodeLike): void;
  disconnect(): void;
}

export interface AudioGainNodeLike extends AudioNodeLike {
  readonly gain: AudioParamLike;
}

export interface AudioBufferLike {
  readonly length: number;
  readonly sampleRate: number;
  readonly duration: number;
}

export interface AudioBufferSourceLike extends AudioNodeLike {
  buffer: AudioBufferLike | null;
  start(when?: number, offset?: number, duration?: number): void;
  stop(when?: number): void;
  addEventListener(type: "ended", listener: () => void): void;
  removeEventListener(type: "ended", listener: () => void): void;
}

/**
 * graph 工厂的产物：Realtime 的 `AudioContext` 与 Offline 的 `OfflineAudioContext`
 * 都满足这个结构。
 *
 * `resume` / `suspend` **刻意不放进来**：Offline 的 `suspend(suspendTime)` 要带时刻参数，
 * 放进来会让 `OfflineAudioContext` 结构上不可赋值。它们由 `AudioAdapterOptions` 单独注入，
 * Offline 不传即 no-op。
 */
export interface AudioAdapterContext {
  readonly currentTime: number;
  readonly state: string;
  readonly destination: AudioNodeLike;
  createGain(): AudioGainNodeLike;
  createBufferSource(): AudioBufferSourceLike;
  decodeAudioData(bytes: ArrayBuffer): Promise<AudioBufferLike>;
}

/** 与 `@repo/engine` 的 `GainLike` 结构一致，刻意不 import。 */
export interface GainLikeAdapter {
  setGain(v: number): void;
  rampTo(v: number, atMs: number): void;
  disconnect(): void;
}

/** 与 `@repo/engine` 的 `SourceLike` 结构一致，刻意不 import。 */
export interface SourceLikeAdapter {
  start(whenMs: number, offsetMs: number, durationMs: number): void;
  stop(atMs: number): void;
  disconnect(): void;
  onended(fn: () => void): () => void;
}

/** 与 `@repo/engine` 的 `AudioGraphLike` 结构一致，刻意不 import。 */
export interface AudioGraphAdapter {
  readonly currentTimeMs: number;
  readonly state: "running" | "suspended" | "closed";
  resume(): Promise<void> | void;
  suspend(): Promise<void> | void;
  createGain(gain: number): GainLikeAdapter;
  createSource(bufferId: string, dest: GainLikeAdapter): SourceLikeAdapter;
  loadBuffer(assetId: string, src: string): Promise<string>;
}

export interface AudioAdapterOptions {
  /** 默认接 `ctx.destination`；导出宿主要接自己的总线时传这里。 */
  readonly destination?: AudioNodeLike;
  /** 默认用全局 `fetch`；测试与离线宿主可注入自己的取字节实现。 */
  readonly fetchBytes?: (src: string) => Promise<ArrayBuffer>;
  /** Realtime 传 `() => ctx.resume()`；Offline 不传（它的 suspend 要带时刻参数）。 */
  readonly resume?: () => Promise<void> | void;
  readonly suspend?: () => Promise<void> | void;
}

/** 适配器侧的可见计数：把"排了个没有 buffer 的源"这类错装配变成可断言的数字，不静默。 */
export interface AudioAdapterCounters {
  /** 成功解码进缓存的素材数。 */
  decoded: number;
  /** `createSource` 拿到未解码 bufferId 的次数（源会静音）。大于 0 即装配错。 */
  missingBuffers: number;
  /** `createSource` 拿到不认识的 dest 的次数（源不接任何节点）。大于 0 即装配错。 */
  unknownDestinations: number;
  /** graph 工厂被调用的次数；Mixer 尚未建图时应为 0（适配器不抢跑）。 */
  contextCreations: number;
}

export interface AudioAdapter {
  /** 直接当作 `createMixer` 的 `deps.createGraph`。 */
  createGraph(): AudioGraphAdapter;
  /** 直接当作 `createMixer` 的 `deps.audioNowMs`。 */
  audioNowMs(): number;
  counters(): AudioAdapterCounters;
}

/**
 * 宿主状态 → Mixer 认的三态。
 * `suspended` / `interrupted`（Safari）/ 任何未知状态一律按"没在走"处理：
 * 让 `audioReading()` 老实返回 null，而不是拿一个不走的时钟去给时间轴校锚。
 */
function mapState(raw: string): "running" | "suspended" | "closed" {
  if (raw === "running") return "running";
  if (raw === "closed") return "closed";
  return "suspended";
}

async function defaultFetchBytes(src: string): Promise<ArrayBuffer> {
  const res = await fetch(src);
  if (!res.ok) throw new Error(`音频素材取回失败：${src}（HTTP ${res.status}）`);
  return res.arrayBuffer();
}

/**
 * 建一个受 Mixer 驱动的 Web Audio 适配器。
 *
 * `createContext` 是**注入的 graph 工厂**：Realtime 与 Offline 传不同的工厂，
 * 适配器本身不区分两者，也不为谁多写一套。
 */
export function createAudioAdapter(
  createContext: () => AudioAdapterContext,
  opts?: AudioAdapterOptions,
): AudioAdapter {
  let ctx: AudioAdapterContext | null = null;
  let contextCreations = 0;

  const context = (): AudioAdapterContext => {
    if (ctx === null) {
      ctx = createContext();
      contextCreations += 1;
    }
    return ctx;
  };

  const fetchBytes = opts?.fetchBytes ?? defaultFetchBytes;
  const buffers = new Map<string, AudioBufferLike>();
  const inflight = new Map<string, Promise<string>>();
  /** 句柄 → 底层节点：`createSource(bufferId, dest)` 要把源接到 dest 的底层增益节点上。 */
  const gainNodes = new WeakMap<GainLikeAdapter, AudioGainNodeLike>();
  let decoded = 0;
  let missingBuffers = 0;
  let unknownDestinations = 0;

  const createGain = (gain: number): GainLikeAdapter => {
    const node = context().createGain();
    node.gain.value = gain;
    node.connect(opts?.destination ?? context().destination);
    const handle: GainLikeAdapter = {
      setGain(value: number): void {
        // 只在建源时出现一次：直接写当前值、不排自动化事件（Mixer 契约，见 audio.ts 头注释）。
        node.gain.value = value;
      },
      rampTo(value: number, atMs: number): void {
        // 到达语义，与 Mixer 的 4 事件 / 3 事件序列一对一，不做任何换算以外的处理。
        node.gain.linearRampToValueAtTime(value, atMs / 1000);
      },
      disconnect(): void {
        node.disconnect();
      },
    };
    gainNodes.set(handle, node);
    return handle;
  };

  const createSource = (bufferId: string, dest: GainLikeAdapter): SourceLikeAdapter => {
    const node = context().createBufferSource();
    const buffer = buffers.get(bufferId);
    if (buffer === undefined) missingBuffers += 1;
    node.buffer = buffer ?? null;
    const target = gainNodes.get(dest);
    if (target === undefined) unknownDestinations += 1;
    else node.connect(target);
    return {
      start(whenMs: number, offsetMs: number, durationMs: number): void {
        const when = whenMs / 1000;
        const offset = Math.max(0, offsetMs) / 1000;
        // durationMs 传 0 表示"播到 buffer 尾"，此时不传 duration（Web Audio 没有"0 表示到尾"的语义）。
        if (durationMs > 0) node.start(when, offset, durationMs / 1000);
        else node.start(when, offset);
      },
      stop(atMs: number): void {
        node.stop(atMs / 1000);
      },
      disconnect(): void {
        node.disconnect();
      },
      onended(fn: () => void): () => void {
        node.addEventListener("ended", fn);
        return () => node.removeEventListener("ended", fn);
      },
    };
  };

  const loadBuffer = (assetId: string, src: string): Promise<string> => {
    if (buffers.has(assetId)) return Promise.resolve(assetId);
    const pending = inflight.get(assetId);
    if (pending !== undefined) return pending;
    const task = (async (): Promise<string> => {
      try {
        const bytes = await fetchBytes(src);
        const buffer = await context().decodeAudioData(bytes);
        buffers.set(assetId, buffer);
        decoded += 1;
        return assetId;
      } finally {
        // 失败也要清掉在途表项，否则同素材永远重试不了。
        inflight.delete(assetId);
      }
    })();
    inflight.set(assetId, task);
    return task;
  };

  const graph: AudioGraphAdapter = {
    get currentTimeMs(): number {
      return context().currentTime * 1000;
    },
    get state(): "running" | "suspended" | "closed" {
      return mapState(context().state);
    },
    resume(): Promise<void> | void {
      return opts?.resume?.();
    },
    suspend(): Promise<void> | void {
      return opts?.suspend?.();
    },
    createGain,
    createSource,
    loadBuffer,
  };

  return {
    createGraph(): AudioGraphAdapter {
      return graph;
    },
    audioNowMs(): number {
      return context().currentTime * 1000;
    },
    counters(): AudioAdapterCounters {
      return { decoded, missingBuffers, unknownDestinations, contextCreations };
    },
  };
}
