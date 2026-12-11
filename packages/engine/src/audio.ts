/**
 * Mixer：把 AudioClipSpec[] 排到声卡时钟上（CHG-038 · T22）。
 *
 * 时间分工（D1 修订 / 派发书 §12.1）：混音器**不定义时间**。
 * 声卡读数由宿主经 `deps.audioNowMs()` 给出，`audioReading()` 再把它喂给 T10 时钟；
 * 时钟推进 t，混音器按 t 排程。漂移检测归时钟，混音器只提供 `realign()` 供时钟硬对齐后调用。
 *
 * 因此这里**没有锚点字段**：每次 apply 只读一次声卡，clip 的声卡时间一律是
 * 「此刻 + 与 t 的差」，不累积、永远不需要补偏移（§12.2）。
 *
 * 排程契约（D2 修订 / §13.1）：`GainLike.rampTo(v, atMs)` 是**到达语义**
 * （在 atMs 到达 v，起点是上一个事件），所以每段前必须补 hold 锚点，
 * 否则淡入会提前、淡出会被拉长成整条 clip：
 *   clip 4 事件：rampTo(0, start) → rampTo(gain, start+fadeIn) → rampTo(gain, end-fadeOut) → rampTo(0, end)
 *   停源 3 事件：rampTo(current, now) → rampTo(0, now+stopFadeMs) → stop(now+stopFadeMs)
 * `setGain` 只在建源时调用一次（源尚未播放，值 0 不可闻）；之后一律 `rampTo`。
 *
 * 本文件不碰宿主全局对象与墙钟 API（门禁 B10 锁，注释里同样不许出现那些字面量）。
 */
import type { AudioReading } from "./clock";

export interface GainLike {
  setGain(v: number): void;
  rampTo(v: number, atMs: number): void;
  disconnect(): void;
}

export interface SourceLike {
  /** whenMs/offsetMs/durationMs 均为声卡时钟下的毫秒；duration 传 0 表示到 buffer 尾。 */
  start(whenMs: number, offsetMs: number, durationMs: number): void;
  stop(atMs: number): void;
  disconnect(): void;
  onended(fn: () => void): () => void;
}

/** 混音器所需的最小音频表面，由宿主注入（engine 不碰具体实现）。 */
export interface AudioGraphLike {
  /** 声卡时间，只用于测量。 */
  readonly currentTimeMs: number;
  readonly state: "running" | "suspended" | "closed";
  resume(): Promise<void> | void;
  suspend(): Promise<void> | void;
  /** 建一个增益节点并挂到 master；返回的节点可被 disconnect。 */
  createGain(gain: number): GainLike;
  /** 建一个 buffer 源并接到 dest。 */
  createSource(bufferId: string, dest: GainLike): SourceLike;
  /** 把素材解码成 buffer；宿主负责实现与缓存。 */
  loadBuffer(assetId: string, src: string): Promise<string>;
}

export interface AudioClipSpec {
  readonly clipId: string;
  readonly assetId: string;
  readonly src: string;
  /** 在时间轴上的起点（整数毫秒）。 */
  readonly startMs: number;
  /** 在时间轴上的长度（整数毫秒）。 */
  readonly durationMs: number;
  readonly fadeInMs: number;
  readonly fadeOutMs: number;
  /** 0..1 */
  readonly gain: number;
}

export interface MixerDeps {
  /** 声卡时钟读数（毫秒），宿主从音频上下文取。 */
  audioNowMs(): number;
  /** 单例由宿主保证。 */
  createGraph(): AudioGraphLike;
}

export interface MixerLimits {
  /** 默认 300 */
  lookaheadMs?: number;
  /** 默认 30 —— 硬停之前必须先衰减这么久 */
  stopFadeMs?: number;
  /** 默认 16 —— **同时活跃源上限**（`active` 里的源数；超出者本帧不排，等槽位空出来）。 */
  maxClips?: number;
}

export interface MixerApplyOptions {
  readonly playing: boolean;
}

export interface MixerCounters {
  scheduled: number;
  started: number;
  stopped: number;
  resyncs: number;
  clampedFades: number;
  failedLoads: number;
}

export interface Mixer {
  apply(tMs: number, clips: readonly AudioClipSpec[], opts: MixerApplyOptions): void;
  seek(tMs: number): void;
  pause(): void;
  resume(tMs: number): void;
  load(clips: readonly AudioClipSpec[]): Promise<void>;
  audioReading(): AudioReading | null;
  realign(): void;
  counters(): MixerCounters;
  destroy(): void;
}

export const MIXER_DESTROYED = "MIXER_DESTROYED";

export class MixerDestroyedError extends Error {
  readonly code = MIXER_DESTROYED;

  constructor() {
    super(MIXER_DESTROYED);
    this.name = "MixerDestroyedError";
  }
}

const DEFAULT_LOOKAHEAD_MS = 300;
const DEFAULT_STOP_FADE_MS = 30;
const DEFAULT_MAX_CLIPS = 16;

interface GainAnchor {
  readonly atMs: number;
  readonly value: number;
}

interface ActiveEntry {
  readonly clipId: string;
  readonly source: SourceLike;
  readonly gain: GainLike;
  /** 建源时发出的 4 个事件，供停源时求"此刻的增益"（hold 锚点要它）。 */
  readonly anchors: readonly GainAnchor[];
  offEnded: () => void;
  stopAtMs: number | null;
  disposed: boolean;
}

/** 按建源时的 4 个锚点分段线性求值；区间外取端点值（两端都是 0）。 */
function gainAt(anchors: readonly GainAnchor[], atMs: number): number {
  const first = anchors[0];
  const last = anchors[anchors.length - 1];
  if (first === undefined || last === undefined) return 0;
  if (atMs <= first.atMs) return first.value;
  if (atMs >= last.atMs) return last.value;
  for (let i = 1; i < anchors.length; i += 1) {
    const prev = anchors[i - 1];
    const next = anchors[i];
    if (prev === undefined || next === undefined) continue;
    if (atMs <= next.atMs) {
      const span = next.atMs - prev.atMs;
      if (span <= 0) return next.value;
      return prev.value + ((next.value - prev.value) * (atMs - prev.atMs)) / span;
    }
  }
  return last.value;
}

/** 图的 resume/suspend 可能返回 Promise；混音器不因它失败而抛（engine 不抛异常）。 */
function quiet(result: Promise<void> | void): void {
  if (result instanceof Promise) result.catch(() => undefined);
}

/** 读数锚点：上次 apply 时的时间轴位置与同刻声卡读数。null = 没有可信锚点。 */
type ReadingAnchor = { readonly tMs: number; readonly audioMs: number } | null;

export function createMixer(deps: MixerDeps, limits?: MixerLimits): Mixer {
  const lookaheadMs = limits?.lookaheadMs ?? DEFAULT_LOOKAHEAD_MS;
  const stopFadeMs = limits?.stopFadeMs ?? DEFAULT_STOP_FADE_MS;
  const maxClips = limits?.maxClips ?? DEFAULT_MAX_CLIPS;

  let destroyed = false;
  let graph: AudioGraphLike | null = null;
  let paused = false;
  let pendingLoads = 0;
  let readingAnchor: ReadingAnchor = null;
  /** 停源淡出结束前不排新源（§5：淡出与淡入叠在同一条 dest 上会出凹陷）。 */
  let blockedUntilAudioMs = Number.NEGATIVE_INFINITY;
  const bufferIds = new Map<string, string>();
  /** 已排过或已判过期的 clipId；每个 clip 只 start 一次（§4.2）。 */
  const startedIds = new Set<string>();
  const active = new Map<string, ActiveEntry>();
  /** 已进停源路径、等 onended 断开的源。 */
  const dying: ActiveEntry[] = [];
  const counters: MixerCounters = {
    scheduled: 0,
    started: 0,
    stopped: 0,
    resyncs: 0,
    clampedFades: 0,
    failedLoads: 0,
  };

  const assertAlive = (): void => {
    if (destroyed) throw new MixerDestroyedError();
  };

  const ensureGraph = (): AudioGraphLike => {
    graph ??= deps.createGraph();
    return graph;
  };

  const disposeEntry = (entry: ActiveEntry): void => {
    if (entry.disposed) return;
    entry.disposed = true;
    entry.offEnded();
    entry.source.disconnect();
    entry.gain.disconnect();
  };

  const retire = (nowAudioMs: number): void => {
    for (let i = dying.length - 1; i >= 0; i -= 1) {
      const entry = dying[i];
      if (entry === undefined) continue;
      if (entry.stopAtMs !== null && entry.stopAtMs <= nowAudioMs) {
        disposeEntry(entry);
        dying.splice(i, 1);
      }
    }
  };

  /** 停源路径（§5）：hold 锚点 → 衰减到 0 → 在衰减终点 stop。三个事件缺一不可。 */
  const stopEntry = (entry: ActiveEntry, nowAudioMs: number): void => {
    if (entry.stopAtMs !== null) return;
    const holdAt = nowAudioMs;
    const current = gainAt(entry.anchors, holdAt);
    entry.gain.rampTo(current, holdAt);
    const rampAt = holdAt + stopFadeMs;
    entry.gain.rampTo(0, rampAt);
    entry.source.stop(rampAt);
    entry.stopAtMs = rampAt;
    counters.stopped += 1;
    active.delete(entry.clipId);
    dying.push(entry);
    if (rampAt > blockedUntilAudioMs) blockedUntilAudioMs = rampAt;
  };

  const stopAllActive = (nowAudioMs: number): void => {
    for (const entry of [...active.values()]) stopEntry(entry, nowAudioMs);
    startedIds.clear();
  };

  const handleNaturalEnd = (entry: ActiveEntry): void => {
    if (entry.stopAtMs !== null) return;
    active.delete(entry.clipId);
    disposeEntry(entry);
  };

  return {
    apply(tMs: number, clips: readonly AudioClipSpec[], opts: MixerApplyOptions): void {
      assertAlive();
      // 每 apply 只读一次声卡（§12.2；B2 的 spy 计数锁这条）。
      const audioNowMs = deps.audioNowMs();
      readingAnchor = { tMs, audioMs: audioNowMs };
      const g = ensureGraph();
      retire(audioNowMs);

      // 裁切路径：仍在响但已不在 clips 里 → 带淡出停掉。
      for (const entry of [...active.values()]) {
        if (!clips.some((c) => c.clipId === entry.clipId)) stopEntry(entry, audioNowMs);
      }

      if (!opts.playing) {
        stopAllActive(audioNowMs);
        return;
      }

      const spanStartAudioMs = audioNowMs;
      const spanEndAudioMs = audioNowMs + lookaheadMs;

      for (const clip of clips) {
        if (startedIds.has(clip.clipId)) continue;
        const startAudioMs = audioNowMs + (clip.startMs - tMs);
        const endAudioMs = audioNowMs + (clip.startMs + clip.durationMs - tMs);
        if (endAudioMs < spanStartAudioMs) {
          startedIds.add(clip.clipId);
          continue;
        }
        if (startAudioMs > spanEndAudioMs) continue;
        if (active.size >= maxClips) continue;
        const bufferId = bufferIds.get(clip.assetId);
        if (bufferId === undefined) continue;

        counters.scheduled += 1;

        const when0 = Math.max(startAudioMs, spanStartAudioMs);
        const offset0 = Math.max(0, spanStartAudioMs - startAudioMs);
        let when = when0;
        let offset = offset0;
        if (when < blockedUntilAudioMs) {
          // 推迟多少就跳多少相位，音画仍对齐。
          const delay = blockedUntilAudioMs - when;
          when = blockedUntilAudioMs;
          offset = offset0 + delay;
        }
        const dur = endAudioMs - when;
        if (dur <= 0) {
          startedIds.add(clip.clipId);
          continue;
        }

        const fadeIn = Math.max(0, clip.fadeInMs);
        const fadeOut = Math.max(0, clip.fadeOutMs);
        let fadeInMs = fadeIn;
        let fadeOutMs = fadeOut;
        if (fadeIn + fadeOut > dur) {
          // 两者重叠会"中间掉到 0 又升回来"，比不淡更糟：各 clamp 到一半并计数（D4）。
          fadeInMs = dur / 2;
          fadeOutMs = dur / 2;
          counters.clampedFades += 1;
        }

        const gainNode = g.createGain(clip.gain);
        // setGain 全程只此一次：源尚未播放，值 0 不可闻；之后一律 rampTo。
        gainNode.setGain(0);
        const source = g.createSource(bufferId, gainNode);
        const anchors: readonly GainAnchor[] = [
          { atMs: when, value: 0 },
          { atMs: when + fadeInMs, value: clip.gain },
          { atMs: endAudioMs - fadeOutMs, value: clip.gain },
          { atMs: endAudioMs, value: 0 },
        ];
        for (const anchor of anchors) gainNode.rampTo(anchor.value, anchor.atMs);
        source.start(when, offset, dur);
        counters.started += 1;
        startedIds.add(clip.clipId);

        const entry: ActiveEntry = {
          clipId: clip.clipId,
          source,
          gain: gainNode,
          anchors,
          offEnded: () => undefined,
          stopAtMs: null,
          disposed: false,
        };
        entry.offEnded = source.onended(() => {
          handleNaturalEnd(entry);
        });
        active.set(clip.clipId, entry);
      }
    },

    seek(tMs: number): void {
      assertAlive();
      // tMs 不被读：清表之后由下一次 apply(tMs, …) 重建——混音器不自建时间账（§12.2）。
      void tMs;
      readingAnchor = null;
      const nowAudioMs = deps.audioNowMs();
      stopAllActive(nowAudioMs);
    },

    pause(): void {
      assertAlive();
      const nowAudioMs = deps.audioNowMs();
      readingAnchor = null;
      stopAllActive(nowAudioMs);
      paused = true;
      quiet(graph?.suspend());
    },

    resume(tMs: number): void {
      assertAlive();
      // 同 seek：tMs 由下一次 apply 给出，这里只负责把图拉回 running。
      void tMs;
      readingAnchor = null;
      paused = false;
      quiet(ensureGraph().resume());
    },

    async load(clips: readonly AudioClipSpec[]): Promise<void> {
      assertAlive();
      const g = ensureGraph();
      const seen = new Set<string>();
      for (const clip of clips) {
        if (seen.has(clip.assetId) || bufferIds.has(clip.assetId)) continue;
        seen.add(clip.assetId);
        pendingLoads += 1;
        try {
          const bufferId = await g.loadBuffer(clip.assetId, clip.src);
          bufferIds.set(clip.assetId, bufferId);
        } catch {
          // 解码失败不抛：计入 failedLoads，等宿主重试或降级（engine 不抛异常）。
          counters.failedLoads += 1;
        } finally {
          pendingLoads -= 1;
        }
      }
    },

    audioReading(): AudioReading | null {
      assertAlive();
      if (graph === null) return null;
      if (graph.state !== "running") return null;
      if (paused) return null;
      if (pendingLoads > 0 || bufferIds.size === 0) return null;
      const anchor = readingAnchor;
      if (anchor === null) return null;
      const elapsed = deps.audioNowMs() - anchor.audioMs;
      return { seconds: (anchor.tMs + elapsed) / 1000 };
    },

    realign(): void {
      assertAlive();
      counters.resyncs += 1;
      readingAnchor = null;
      stopAllActive(deps.audioNowMs());
      // 硬对齐后重建：上一轮淡出占住的 dest 不再推迟新排程（否则新锚点会被旧淡出拖偏）。
      blockedUntilAudioMs = Number.NEGATIVE_INFINITY;
    },

    counters(): MixerCounters {
      assertAlive();
      return { ...counters };
    },

    destroy(): void {
      assertAlive();
      const nowAudioMs = deps.audioNowMs();
      // 停源走同一条淡出路径；正在淡出的源**不立即断开**（那等于硬停），
      // 由 onended 在停源时刻断开。
      stopAllActive(nowAudioMs);
      bufferIds.clear();
      destroyed = true;
    },
  };
}
