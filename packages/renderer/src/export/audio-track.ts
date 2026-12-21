/**
 * 导出音轨（`T46`）：把 `scene.audio` 的 cue 离线混成一条 PCM，再编成 Opus 块。
 *
 * ## 为什么不能复用 engine 的 Mixer
 * `@repo/engine` 的 `createMixer` 是**实时前瞻排程器**：每次 `apply(tMs, clips)` 读一次
 * `audioNowMs()`，只在 `lookaheadMs` 窗口里排源。`OfflineAudioContext` 在 `startRendering()`
 * 之前 `currentTime` 恒为 0，排程器会永远卡在 0 处反复排同一批源——它服务的是"现在该响什么"，
 * 而导出要的是"整条时间轴一次算完"。两者的时间模型不同，硬接只会产出一份错误的混音。
 *
 * 这里走 Web Audio 自己的**采样级排程**：每个 cue 一个 `BufferSource → Gain`，
 * 淡入淡出用 `linearRampToValueAtTime` 排到具体时刻，`startRendering()` 一次性渲染。
 * 时间由采样点决定，不受墙钟影响——这与导出视频"时间戳只由帧点决定"是同一条纪律。
 *
 * ## 失败语义：整条音轨要么全有，要么明示没有
 * 任何一条 cue 取不到 / 解不开，都抛 `AudioTrackUnavailableError`（带 clipId 与原因）。
 * **不做"跳过一个 cue 继续"**：那样会产出一份音画错位却看不出来的片子，比无声更糟。
 * 由 `exportVideo` 捕获后在 `ExportResult.audio.reason` 里写明，宿主必须显示出来。
 *
 * ## 可注入
 * 浏览器 API（`OfflineAudioContext` / `AudioEncoder` / `AudioData`）全部收在工厂参数后面，
 * 所以 node 里能用替身跑完整排程与分块逻辑，只有"浏览器 API 那层"是替身。
 */

/** 时间轴上的一条音频 cue（`scene.audio` 项 + 场景起点已累加） */
export interface ExportAudioClip {
  /** 排程身份，只用于报错定位 */
  readonly clipId: string;
  /** 素材地址（喂给 `resolveSrc`） */
  readonly src: string;
  /** 时间轴起点（毫秒） */
  readonly startMs: number;
  readonly durationMs: number;
  readonly fadeInMs: number;
  readonly fadeOutMs: number;
  /** 0..1 */
  readonly gain: number;
}

/** `OfflineAudioContext` 里本模块用到的表面 */
export interface OfflineAudioParamLike {
  value: number;
  setValueAtTime(value: number, when: number): void;
  linearRampToValueAtTime(value: number, when: number): void;
}

export interface OfflineAudioGainLike {
  readonly gain: OfflineAudioParamLike;
  connect(destination: unknown): void;
  disconnect(): void;
}

export interface OfflineAudioBufferLike {
  readonly duration: number;
  readonly length: number;
  readonly numberOfChannels: number;
  readonly sampleRate: number;
  getChannelData(channel: number): Float32Array;
}

export interface OfflineAudioSourceLike {
  buffer: OfflineAudioBufferLike | null;
  connect(destination: unknown): void;
  disconnect(): void;
  start(when?: number, offset?: number, duration?: number): void;
  stop(when?: number): void;
}

export interface OfflineAudioContextLike {
  readonly sampleRate: number;
  readonly length: number;
  readonly destination: unknown;
  createGain(): OfflineAudioGainLike;
  createBufferSource(): OfflineAudioSourceLike;
  decodeAudioData(bytes: ArrayBuffer): Promise<OfflineAudioBufferLike>;
  startRendering(): Promise<OfflineAudioBufferLike>;
}

/** `AudioData` 最小表面：导出只用 `close()`，其余由编码器读 */
export interface AudioDataLike {
  close(): void;
}

export interface AudioDataInitLike {
  readonly format: "f32-planar";
  readonly sampleRate: number;
  readonly numberOfFrames: number;
  readonly numberOfChannels: number;
  /** 微秒 */
  readonly timestamp: number;
  /** 平面布局：先 ch0 全部采样，再 ch1 */
  readonly data: Float32Array;
}

export type AudioDataFactory = (init: AudioDataInitLike) => AudioDataLike;

/** 编码块的最小表面：只要求 `timestamp`（微秒），供封装层按时间交错 */
export interface EncodedAudioChunkLike {
  readonly timestamp: number;
}

export interface EncodedAudioChunkMetadataLike {
  readonly decoderConfig?: unknown;
}

/** 音轨编码：WebM 容器要 Opus，MP4 容器要 AAC（`T60 = P-05`） */
export type AudioCodec = "opus" | "aac";

export interface AudioEncoderInitLike {
  readonly config: {
    /** WebCodecs 编码串：`opus` 或 `mp4a.40.2`（AAC-LC） */
    readonly codec: "opus" | "mp4a.40.2";
    readonly sampleRate: number;
    readonly numberOfChannels: number;
    readonly bitrate: number;
  };
  readonly output: (chunk: EncodedAudioChunkLike, meta?: EncodedAudioChunkMetadataLike) => void;
  readonly error: (reason: Error) => void;
}

export interface AudioEncoderLike {
  encode(data: AudioDataLike): void;
  flush(): Promise<void>;
  close(): void;
}

export type AudioEncoderFactory = (init: AudioEncoderInitLike) => AudioEncoderLike;

/** 音轨不可用：整条放弃，原因必须传给宿主 */
export class AudioTrackUnavailableError extends Error {
  readonly code = "AUDIO_TRACK_UNAVAILABLE";
  constructor(reason: string) {
    super(reason);
    this.name = "AudioTrackUnavailableError";
  }
}

export interface AudioTrackDeps {
  readonly createContext?:
    | ((sampleRate: number, numberOfChannels: number, length: number) => OfflineAudioContextLike)
    | undefined;
  readonly fetchBytes?: ((src: string) => Promise<ArrayBuffer>) | undefined;
  readonly resolveSrc?: ((src: string) => string) | undefined;
  readonly createEncoder?: AudioEncoderFactory | undefined;
  readonly createAudioData?: AudioDataFactory | undefined;
  /** 默认 48000（Opus 只收 8/12/16/24/48kHz，48k 最通用） */
  readonly sampleRate?: number | undefined;
  /** 默认 2（stereo 封顶，不做多声道） */
  readonly numberOfChannels?: number | undefined;
  /** 编码分块粒度，默认 20ms（Opus 帧长的整数倍） */
  readonly chunkMs?: number | undefined;
  /**
   * 音频编码，默认 `"opus"`（WebM 容器）。
   * MP4 容器必须传 `"aac"`：MP4 里放不了 Opus（能放，但播放器支持面窄到没法当默认），
   * 我们只出 `avc1 + mp4a.40.2` 这一种标准组合。
   */
  readonly codec?: AudioCodec | undefined;
}

export interface EncodedAudioChunkWithMeta {
  readonly chunk: EncodedAudioChunkLike;
  readonly meta: EncodedAudioChunkMetadataLike | undefined;
}

export interface RenderedAudioTrack {
  readonly chunks: readonly EncodedAudioChunkWithMeta[];
  readonly sampleRate: number;
  readonly numberOfChannels: number;
  readonly frameCount: number;
  readonly durationMs: number;
}

const DEFAULT_SAMPLE_RATE = 48_000;
const DEFAULT_CHANNELS = 2;
const DEFAULT_CHUNK_MS = 20;
const AUDIO_BITRATE = 128_000;

/** 毫秒 → 秒，取到微秒（Web Audio 的时刻精度是采样级，微秒足够且能消掉浮点尾巴） */
const roundSec = (ms: number): number => Math.round(ms * 1000) / 1_000_000;

/** 宿主没给 fetch 时用全局 fetch；测试与 node 宿主必须注入 */
async function defaultFetchBytes(src: string): Promise<ArrayBuffer> {
  const response = await fetch(src);
  if (!response.ok) throw new Error(`HTTP ${String(response.status)}`);
  return response.arrayBuffer();
}

const createOfflineContextDefault = (
  sampleRate: number,
  numberOfChannels: number,
  length: number,
): OfflineAudioContextLike => {
  const ctor = (globalThis as unknown as {
    OfflineAudioContext?: new (channels: number, length: number, sampleRate: number) => OfflineAudioContextLike;
  }).OfflineAudioContext;
  if (ctor === undefined) {
    throw new AudioTrackUnavailableError("这个环境没有 OfflineAudioContext，无法离线混音");
  }
  return new ctor(numberOfChannels, length, sampleRate);
};

const createWebCodecsAudioData: AudioDataFactory = (init) => {
  const ctor = (globalThis as unknown as {
    AudioData?: new (init: AudioDataInitLike) => AudioDataLike;
  }).AudioData;
  if (ctor === undefined) throw new AudioTrackUnavailableError("这个环境没有 WebCodecs AudioData");
  return new ctor(init);
};

const createWebCodecsAudioEncoder: AudioEncoderFactory = ({ config, output, error }) => {
  const ctor = (globalThis as unknown as {
    AudioEncoder?:
      | (new (init: {
          output: (chunk: EncodedAudioChunkLike, meta?: EncodedAudioChunkMetadataLike) => void;
          error: (reason: Error) => void;
        }) => {
          configure(config: AudioEncoderInitLike["config"]): void;
          encode(data: AudioDataLike): void;
          flush(): Promise<void>;
          close(): void;
        })
      | undefined;
  }).AudioEncoder;
  if (ctor === undefined) {
    // Safari 16.4 之前没有 AudioEncoder：这条必须明示，不能悄悄出一段无声视频
    throw new AudioTrackUnavailableError("这个浏览器没有 WebCodecs AudioEncoder（Safari 16.4 以下）");
  }
  const encoder = new ctor({ output, error });
  encoder.configure({
    codec: config.codec,
    sampleRate: config.sampleRate,
    numberOfChannels: config.numberOfChannels,
    bitrate: config.bitrate,
  });
  return {
    encode(data) {
      encoder.encode(data);
    },
    flush(): Promise<void> {
      return encoder.flush();
    },
    close(): void {
      encoder.close();
    },
  };
};

/**
 * 把 cue 表混成一条 PCM。
 *
 * 三处边界，全部有意为之：
 * - cue 超出总时长 → 截断到总时长（不延长作品）；
 * - `fadeIn + fadeOut > 时长` → 先保淡入，淡出压到剩余长度（与 engine 的 `clampedFades` 同向）；
 * - 无淡入/淡出时也在末端写一次 0，避免直接 `stop()` 造成爆音。
 */
export async function mixTimeline(
  clips: readonly ExportAudioClip[],
  durationMs: number,
  deps: AudioTrackDeps = {},
): Promise<OfflineAudioBufferLike> {
  const sampleRate = deps.sampleRate ?? DEFAULT_SAMPLE_RATE;
  const channels = deps.numberOfChannels ?? DEFAULT_CHANNELS;
  const frames = Math.max(1, Math.ceil((durationMs * sampleRate) / 1000));
  const createContext = deps.createContext ?? createOfflineContextDefault;
  const fetchBytes = deps.fetchBytes ?? defaultFetchBytes;
  const resolveSrc = deps.resolveSrc ?? ((src: string): string => src);

  const context = createContext(sampleRate, channels, frames);
  for (const clip of clips) {
    const startMs = Math.max(0, clip.startMs);
    const endMs = Math.min(durationMs, clip.startMs + clip.durationMs);
    if (endMs <= startMs) continue;

    let bytes: ArrayBuffer;
    try {
      bytes = await fetchBytes(resolveSrc(clip.src));
    } catch (reason) {
      throw new AudioTrackUnavailableError(
        `音频素材取不到（${clip.clipId}）：${reason instanceof Error ? reason.message : String(reason)}`,
      );
    }
    let buffer: OfflineAudioBufferLike;
    try {
      buffer = await context.decodeAudioData(bytes);
    } catch (reason) {
      throw new AudioTrackUnavailableError(
        `音频素材解码失败（${clip.clipId}）：${reason instanceof Error ? reason.message : String(reason)}`,
      );
    }

    const source = context.createBufferSource();
    source.buffer = buffer;
    const gainNode = context.createGain();
    source.connect(gainNode);
    gainNode.connect(context.destination);

    // 一律在**毫秒空间**算完再换算成秒：`1.2 - 0.4` 这种减法留在秒上会给出 0.7999999999999999，
    // 排程点差一微秒听不出来，但断言会红，且调试时让人怀疑排程写错了
    const fadeInMs = Math.min(Math.max(0, clip.fadeInMs), endMs - startMs);
    let fadeOutMs = Math.min(Math.max(0, clip.fadeOutMs), endMs - startMs);
    if (fadeInMs + fadeOutMs > endMs - startMs) {
      fadeOutMs = Math.max(0, endMs - startMs - fadeInMs);
    }
    const t0 = roundSec(startMs);
    const t1 = roundSec(endMs);
    const goal = clip.gain;

    gainNode.gain.setValueAtTime(fadeInMs > 0 ? 0 : goal, t0);
    if (fadeInMs > 0) gainNode.gain.linearRampToValueAtTime(goal, roundSec(startMs + fadeInMs));
    if (fadeOutMs > 0) {
      gainNode.gain.setValueAtTime(goal, roundSec(endMs - fadeOutMs));
      gainNode.gain.linearRampToValueAtTime(0, t1);
    } else {
      gainNode.gain.setValueAtTime(goal, t1);
    }

    source.start(t0, 0, roundSec(endMs - startMs));
    source.stop(t1);
  }

  return context.startRendering();
}

/**
 * 把 PCM 切成 Opus 块。
 *
 * `timestamp` 由**采样点**算（`offset / sampleRate * 1e6`），与视频侧"时间戳只由帧点决定"
 * 同一条纪律；不用墙钟、不用累计浮点（每块单独乘除，避免误差累积）。
 */
export async function encodeTimeline(
  pcm: OfflineAudioBufferLike,
  deps: AudioTrackDeps = {},
): Promise<RenderedAudioTrack> {
  const sampleRate = pcm.sampleRate;
  const channels = pcm.numberOfChannels;
  const frameCount = pcm.length;
  const chunkMs = deps.chunkMs ?? DEFAULT_CHUNK_MS;
  const chunkFrames = Math.max(1, Math.round((chunkMs * sampleRate) / 1000));
  const audioCodec: AudioCodec = deps.codec ?? "opus";
  const createEncoder = deps.createEncoder ?? createWebCodecsAudioEncoder;
  const createAudioData = deps.createAudioData ?? createWebCodecsAudioData;

  const chunks: EncodedAudioChunkWithMeta[] = [];
  const failures: Error[] = [];
  const encoder = createEncoder({
    config: {
      codec: audioCodec === "aac" ? "mp4a.40.2" : "opus",
      sampleRate,
      numberOfChannels: channels,
      bitrate: AUDIO_BITRATE,
    },
    output: (chunk, meta) => {
      chunks.push({ chunk, meta });
    },
    error: (reason) => {
      failures.push(reason);
    },
  });

  try {
    for (let offset = 0; offset < frameCount; offset += chunkFrames) {
      const count = Math.min(chunkFrames, frameCount - offset);
      const data = new Float32Array(count * channels);
      for (let channel = 0; channel < channels; channel += 1) {
        data.set(pcm.getChannelData(channel).subarray(offset, offset + count), channel * count);
      }
      const audioData = createAudioData({
        format: "f32-planar",
        sampleRate,
        numberOfFrames: count,
        numberOfChannels: channels,
        timestamp: Math.round((offset * 1_000_000) / sampleRate),
        data,
      });
      try {
        encoder.encode(audioData);
      } finally {
        audioData.close();
      }
      const failure = failures[0];
      if (failure !== undefined) throw new AudioTrackUnavailableError(`音频编码失败：${failure.message}`);
    }
    await encoder.flush();
  } finally {
    encoder.close();
  }

  const afterFlush = failures[0];
  if (afterFlush !== undefined) {
    throw new AudioTrackUnavailableError(`音频编码失败：${afterFlush.message}`);
  }
  // 一块都没编出来：说明这个环境的编码器实际上不可用，宁可明示无音轨
  if (chunks.length === 0) {
    throw new AudioTrackUnavailableError("音频编码器没有产出任何数据块");
  }

  return {
    chunks,
    sampleRate,
    numberOfChannels: channels,
    frameCount,
    durationMs: Math.round((frameCount * 1000) / sampleRate),
  };
}

/** 一条龙：混音 → 编码。宿主只调这个 */
export async function renderAudioTrack(
  clips: readonly ExportAudioClip[],
  durationMs: number,
  deps: AudioTrackDeps = {},
): Promise<RenderedAudioTrack> {
  if (clips.length === 0) {
    throw new AudioTrackUnavailableError("作品里没有音频");
  }
  const pcm = await mixTimeline(clips, durationMs, deps);
  return encodeTimeline(pcm, deps);
}
