/**
 * 导出合成（T32 阶段 B）。
 *
 * 一条命令式接口：给一份文档 + 参数，吐出一段可播放的 WebM 与一份逐帧进度。
 * 四条纪律：
 *
 * - **不自建绘制管线**。每一帧都经 `renderToCanvas` 的 `onFrame` 交到本文件，
 *   这里只负责把它包成编码帧送进编码器。`onFrame` 本身就是帧循环，
 *   所以"帧序唯一来源"由结构保证，不靠纪律。
 * - **帧序只算一次**。`frames` 来自 `planFrames`（与 `renderToCanvas` 内部同一个纯函数），
 *   本文件只读它、不重算；每帧还把回调给的 `t` 与 `frames[index]` 对一遍，
 *   对不上直接抛错——两套帧序不许并存。
 * - **时间戳只由帧点决定**。`timestamp = t * 1000`（微秒），`t` 就是 `planFrames[index]`；
 *   不用墙钟、不用渲染耗时，也不用"帧序号 × 1e6 / fps"（那会与 `planFrames` 的取整错开）。
 * - **位图恰好 close 一次**（B11）。所有权在 `onFrame` 交到本函数手上，
 *   无论这一帧编码成功、拒收还是取消，都要在 `finally` 里关掉并计数。
 *
 * 编码走 A 案：WebCodecs `VideoEncoder`，容器由运行时探测决定（`T60 = P-05`）：
 * **MP4（`avc1` + AAC + `mp4-muxer`）优先，探测不过就降级 WebM（`vp8` + Opus + `webm-muxer`）**
 * 并在 `ExportResult.formatReason` 里写明为什么。理由是 `avc1.42E01E` 在内嵌 Chromium 148
 * 上 `supported:false`（开源构建无专有编解码器），而用户真实 Chrome/Safari 支持——
 * 所以"能不能出 MP4"只能问运行时，不能写死在代码里。`MediaRecorder` 那条退路
 * 没实现——它的帧时间戳由浏览器按墙钟给，慢机器上时长会漂。
 * WebM 那一侧还得替库补一处元数据（容器总时长，见 `writeWebmDuration`）；MP4 不需要，
 * 理由见 `mp4.ts` 文件头。
 *
 * 浏览器 API 只在本文件出现，且全部收在三个可注入的工厂后面
 * （`createEncoder` / `createMuxer` / `createVideoFrame`），所以 node 里能用替身跑全流程。
 */
import { ArrayBufferTarget, Muxer } from "webm-muxer";
import type { Doc } from "@repo/schema";
import { planFrames, totalDuration } from "../frames";
import { renderToCanvas } from "../renderToCanvas";
import type {
  FrameSink,
  OffscreenVideoCounters,
  OffscreenVideoOptions,
  ResolveFrame,
} from "../renderToCanvas";
import { AudioTrackUnavailableError, renderAudioTrack } from "./audio-track";
import type { AudioCodec } from "./audio-track";
import { chooseContainer, probeExportFormat } from "./formats";
import type { ExportContainer, ExportFormatRequest, ExportFormatSupport } from "./formats";
import { createMp4Muxer } from "./mp4";
import type {
  AudioDataFactory,
  AudioEncoderFactory,
  ExportAudioClip,
  OfflineAudioContextLike,
  RenderedAudioTrack,
} from "./audio-track";
import { createExportScheduler } from "./scheduler";
import type { ExportProgress, SchedulerDeps } from "./scheduler";

/**
 * 宿主接线 `layersFor(t, target)` 时要用到这个类型。本文件只做原样再导出，
 * 不重定义等价类型（§3.3）。
 */
export type { FrameTarget } from "../renderToCanvas";

/** 导出固定 dpr = 1：不做 2× 高清，避免像素门禁与预览 dpr 混在一起（§10 偏离 3） */
const EXPORT_DPR = 1;
// 背压口径从 export-budget 取（唯一来源）：生产用 8、基准 harness 用 16，两者故意不等，
// 理由写在 export-budget.ts 的文件头。不要把这两个数在本地再抄一遍。
import {
  EXPORT_BACKPRESSURE_POLL_MS as BACKPRESSURE_POLL_MS,
  EXPORT_BACKPRESSURE_QUEUE_LIMIT as BACKPRESSURE_QUEUE_LIMIT,
} from "./export-budget.ts";
export const EXPORT_MIME_TYPE = "video/webm";
/** 探测用的音频默认参数：与 `audio-track.ts` 的默认值一致（不改音轨，只用来问"能不能编"） */
const AUDIO_SAMPLE_RATE = 48_000;
const AUDIO_CHANNELS = 2;
export const EXPORT_MP4_MIME_TYPE = "video/mp4";
/** WebM 里 Duration 元素的字节头：ID 0x4489 + size 0x88（8 字节 VINT） */
const DURATION_ELEMENT_PREFIX: readonly number[] = [0x44, 0x89, 0x88];
/** Duration 的值的宽度（float64） */
const FLOAT64_BYTES = 8;

/**
 * 编码器配置。`codec` 是 WebCodecs 编码串：WebM 走 `"vp8"`，MP4 走探测出来的 `"avc1.xxxxxx"`。
 * 码率固定不做自适应（§10 偏离 5）。
 *
 * `avc` 只在 H.264 时出现，且必须是 `{ format: "avc" }`：默认的 `annexb` 出的是带起始码的
 * 裸流，MP4 里要长度前缀样本 + `avcC`，两种形状不能混。
 */
export interface ExportEncoderConfig {
  readonly codec: "vp8" | `avc1.${string}`;
  readonly width: number;
  readonly height: number;
  readonly bitrate: number;
  readonly framerate: number;
  readonly avc?: { readonly format: "avc" } | undefined;
}

/**
 * 编码器表面。`encode` 返回 false = 拒收：WebCodecs 自己只会排队（恒 true），
 * 这个返回值是给宿主自定义编码器留的——拒收必须被计成丢帧，不许静默。
 */
export interface ExportEncoder {
  encode(frame: VideoFrame, options: { readonly keyFrame: boolean }): boolean;
  readonly queueSize: number;
  flush(): Promise<void>;
  close(): void;
}

export interface ExportEncoderInit {
  readonly config: ExportEncoderConfig;
  readonly output: (chunk: EncodedVideoChunk, meta?: EncodedVideoChunkMetadata) => void;
  readonly error: (reason: Error) => void;
}

export type ExportEncoderFactory = (init: ExportEncoderInit) => ExportEncoder;

export interface ExportMuxerInit {
  /** 容器。省略 = `"webm"`（`T60` 之前的所有调用点都不用改） */
  readonly container?: ExportContainer | undefined;
  /** 视频轨编码标识：WebM 是 `V_VP8`，MP4 是 `AVC` */
  readonly codec: "V_VP8" | "AVC";
  readonly width: number;
  readonly height: number;
  readonly frameRate: number;
  /**
   * 时间轴总长（整数毫秒）。封装器有责任让容器报出的时长等于它——
   * webm-muxer 自己算不出来，见 `writeWebmDuration`；mp4-muxer 用逐帧 duration 自算，
   * 读这个字段只为让两个适配器的入参形状一致。
   */
  readonly durationMs: number;
  /**
   * 有音轨时才传。`undefined` = 纯视频路径（T32 的行为逐字节不变）。
   * 传了就必须真的加 `audio` 轨，否则容器里没有声音而时长又按音频算，会自相矛盾。
   */
  readonly audio?:
    | {
        readonly codec: "A_OPUS" | "AAC";
        readonly sampleRate: number;
        readonly numberOfChannels: number;
      }
    | undefined;
}

export interface ExportMuxer {
  addVideoChunk(chunk: EncodedVideoChunk, meta?: EncodedVideoChunkMetadata): void;
  /**
   * 音轨块。可选：纯视频宿主不必实现；`exportVideo` 发现缺这个方法时会把
   * `audio.included` 置 false 并写明原因，**不会静默出哑片**。
   */
  addAudioChunk?(chunk: EncodedAudioChunk, meta?: EncodedAudioChunkMetadata): void;
  finalize(): void;
  toArrayBuffer(): ArrayBuffer;
}

export type ExportMuxerFactory = (init: ExportMuxerInit) => ExportMuxer;

/** 时间戳与时长一律微秒（WebCodecs 的口径） */
export interface ExportVideoFrameInit {
  readonly timestamp: number;
  readonly duration: number;
}

export type ExportVideoFrameFactory = (
  source: ImageBitmap,
  init: ExportVideoFrameInit,
) => VideoFrame;

export interface ExportVideoOptions {
  readonly fps: number;
  readonly width: number;
  readonly height: number;
  readonly bitrate: number;
  /** 逐帧求值入口，宿主用 engine 的 locateFrame + resolveScene 组装（CHG-017） */
  readonly resolveFrame: ResolveFrame;
  readonly resolveAsset?: ((url: string) => string) | undefined;
  /** 视频层接线，原样透传给 renderToCanvas（池与 layersFor 都归宿主） */
  readonly video?: OffscreenVideoOptions | undefined;
  readonly signal?: AbortSignal | undefined;
  /** 进度 / 取消 / 时钟注入（调度器是纯状态机，三样都从外面来） */
  readonly scheduler: SchedulerDeps;
  readonly createEncoder?: ExportEncoderFactory | undefined;
  readonly createMuxer?: ExportMuxerFactory | undefined;
  readonly createVideoFrame?: ExportVideoFrameFactory | undefined;
  /**
   * 容器选择（`T60`）：`"auto"` 或省略 = 探测（MP4 能出就出 MP4，否则降级 WebM）。
   * 强指 `"webm"` / `"mp4"` 是给诊断与 e2e 用的——后者不做支持性否决，编不出来就让
   * 编码器在 `configure()` 或第一帧上直接报错，别在这里替它猜。
   */
  readonly format?: ExportFormatRequest | undefined;
  /** 探测注入（node 里用替身把三条分支跑全）；省略 = 问 `globalThis.VideoEncoder` / `AudioEncoder` */
  readonly probeFormat?:
    | ((input: {
        readonly width: number;
        readonly height: number;
        readonly framerate: number;
        readonly bitrate: number;
        readonly sampleRate: number;
        readonly numberOfChannels: number;
      }) => Promise<ExportFormatSupport>)
    | undefined;
  /**
   * 音轨输入（`T46`）。省略 = 纯视频导出（历史行为）。
   * `clips` 由宿主从 `doc.scenes[].audio` 累加场景起点得出（与播放页 `buildAudioClips` 同源）。
   */
  readonly audio?: ExportAudioOptions | undefined;
}

/** 音轨输入：cue 表 + 取字节/解码/编码/混音的注入点 */
export interface ExportAudioOptions {
  readonly clips: readonly ExportAudioClip[];
  readonly fetchBytes?: ((src: string) => Promise<ArrayBuffer>) | undefined;
  readonly resolveSrc?: ((src: string) => string) | undefined;
  readonly sampleRate?: number | undefined;
  readonly numberOfChannels?: number | undefined;
  readonly chunkMs?: number | undefined;
  /** node 单测注入：`OfflineAudioContext` 替身 */
  readonly createContext?:
    | ((sampleRate: number, numberOfChannels: number, length: number) => OfflineAudioContextLike)
    | undefined;
  readonly createEncoder?: AudioEncoderFactory | undefined;
  readonly createAudioData?: AudioDataFactory | undefined;
}

/** 音轨结论。`included=false` 时必须把 `reason` 显示给用户，绝不允许悄悄出哑片 */
export interface ExportAudioStatus {
  readonly included: boolean;
  readonly reason: string | null;
  /** 编出来的音频块数（included=true 时 > 0） */
  readonly chunks: number;
}

export interface ExportCounters {
  /** video-adapter 自建的游离解码器数（应 ≈ 视频层数，不是帧数） */
  readonly selfBuilt: number;
  /** 账本未命中且不许自建的次数（导出路径应恒为 0） */
  readonly missed: number;
  /** 因编码器排队而等待的次数 */
  readonly backpressureWaits: number;
  /** 编码失败（拒收或编码器报错）次数 */
  readonly encodeFailures: number;
  /** `bitmap.close()` 的调用次数（B11：必须 === 帧数） */
  readonly bitmapsClosed: number;
}

export interface ExportResult {
  readonly blob: Blob;
  readonly mimeType: string;
  /** 容器（`T60`）。`mp4` 时文件名后缀必须是 `.mp4`，宿主不许再写死 `.webm` */
  readonly container: ExportContainer;
  /** 视频编码串（MP4 是 `avc1.*`，WebM 是 `vp8`） */
  readonly videoCodec: string;
  /**
   * 降级原因（`T60`）。`null` = 一次就成了。
   * 非 `null` 时**必须显示给用户**：静默降级会让人以为拿到的是 MP4。
   */
  readonly formatReason: string | null;
  readonly framesTotal: number;
  readonly framesEncoded: number;
  /**
   * 时间轴总长（= `totalDuration(doc)`，也是我们要写进容器的值）。
   * 容器是否真的报了这么长，由探针用 `<video>` 复核（§11 第 3 条 / §15.3）——
   * 这个字段是我们"意图"，不是"读数"。
   */
  readonly durationMs: number;
  /** 本轮只实现 A 案，如实写死，不把别的实现伪装成 WebCodecs */
  readonly encoder: "webcodecs";
  readonly counters: ExportCounters;
  /** 音轨结论（`T46`）。纯视频导出时 `included=false`、`reason` 说明"这次导出没有音轨" */
  readonly audio: ExportAudioStatus;
  readonly progress: ExportProgress;
}

/** 导出被取消（宿主 `shouldCancel()` 或 `signal`）。此时不产出文件。 */
export class ExportCancelledError extends Error {
  constructor() {
    super("导出已取消");
    this.name = "ExportCancelledError";
  }
}

const createWebCodecsEncoder: ExportEncoderFactory = ({ config, output, error }) => {
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      output(chunk, meta);
    },
    error: (reason) => {
      error(reason);
    },
  });
  encoder.configure({
    codec: config.codec,
    width: config.width,
    height: config.height,
    bitrate: config.bitrate,
    framerate: config.framerate,
    // 只有 H.264 才带：vp8 给了这个键在部分实现上会被判成非法配置
    ...(config.avc === undefined ? {} : { avc: config.avc }),
  });
  return {
    encode(frame, options) {
      encoder.encode(frame, { keyFrame: options.keyFrame });
      // WebCodecs 只会排队，不会拒收；拒收那条路留给宿主自定义编码器
      return true;
    },
    get queueSize(): number {
      return encoder.encodeQueueSize;
    },
    flush(): Promise<void> {
      return encoder.flush();
    },
    close(): void {
      if (encoder.state !== "closed") encoder.close();
    },
  };
};

/**
 * 把 WebM 的 SegmentInfo/Duration 改成真实时长。
 *
 * 为什么要改：`webm-muxer@5.1.4` 的视频路径**根本不读逐帧时长**——`addVideoChunk()`
 * 只把 `data / type / timestamp` 转给 `addVideoChunkRaw()`（build/webm-muxer.mjs:671），
 * `duration` 直接丢；而 `_duration = max(_duration, msTimestamp)`（:1253）又只取时间戳。
 * 于是 `finalize()`（:820）写进 SegmentInfo/Duration 的就是**最后一帧的时间戳**：
 * 10s@30fps 报 9967ms，整帧末帧时长没进容器，播放器可能直接丢末帧。
 * 我们这侧时间戳与 `VideoFrame.duration` 都是按 `planFrames` 铺满到 `totalDuration` 的，
 * 缺的只是这一处元数据，而库没有任何公开入口能设它（MuxerOptions 全量核过）。
 * 二期迁 Mediabunny 时这个函数连同本注释一起删（CHG-041 偏离项）。
 *
 * **这是补偿，不是实现**（§16.2 ③）：容器时长的正确算式属于封装器，我们只是替
 * 上游把缺的那一笔补上。下面那句"抛错"是刻意设计的 **tripwire**：库一升级、写法一改，
 * 这里就响亮地失败，而不是静默交出错的时长。后人**不得**给它包 try/catch 吞掉，
 * 也不得改成"没找到就算了"——那等于把警报拆了，回到一个没人知道的精度缺陷。
 *
 * 字节形状是确定的：元素 ID `0x44 0x89`（Duration）+ size `0x88`（8 字节 VINT）+
 * float64 大端（`writeEBML` 的 EBMLFloat64 分支）。`TimestampScale` 恒为 1e6，所以
 * 单位就是毫秒。
 *
 * 只改 8 个字节，不动任何长度，所以父元素的 size 依然成立。
 *
 * 失败一律抛错、绝不产出"看起来对"的文件：命中 0 处或多于 1 处，或者现值不等于
 * `libraryMs`（说明容器不是我们以为的那个形状、或库改了算法），都宁可导出失败。
 *
 * @throws Error 定位不唯一或现值对不上时。
 */
export function writeWebmDuration(buffer: ArrayBuffer, libraryMs: number, actualMs: number): void {
  if (buffer.byteLength < DURATION_ELEMENT_PREFIX.length + FLOAT64_BYTES) {
    throw new Error(
      `容器时长回写失败：产物只有 ${buffer.byteLength} 字节，装不下一个 Duration 元素`,
    );
  }
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const hits: number[] = [];
  for (let offset = 0; offset + DURATION_ELEMENT_PREFIX.length + FLOAT64_BYTES <= bytes.length; offset += 1) {
    if (DURATION_ELEMENT_PREFIX.some((byte, index) => bytes[offset + index] !== byte)) continue;
    // 光凭三个字节的 ID + size 不足以在几 MB 的码流里说"这就是 Duration"，
    // 再要求它的值等于我们自己复刻算出来的那个数——这是把假阳性压到零的那道锁
    if (view.getFloat64(offset + DURATION_ELEMENT_PREFIX.length, false) !== libraryMs) continue;
    hits.push(offset);
  }
  if (hits.length !== 1) {
    throw new Error(
      `容器时长回写失败：按 "44 89 88 + float64=${libraryMs}" 找 Duration 元素命中 ${hits.length} 处（要恰好 1 处）。` +
        "容器形状与预期不符时不改字节，宁可导出失败，别交一个没改的文件出去。",
    );
  }
  const hit = hits[0];
  if (hit === undefined) return;
  view.setFloat64(hit + DURATION_ELEMENT_PREFIX.length, actualMs, false);
}

/**
 * 默认封装适配器（webm-muxer）。
 *
 * 导出只为用例能直接驱动它：node 里没有 WebCodecs，`exportVideo` 那条路进不去真封装器，
 * 而"回写确实发生在把 buffer 交出去之前"只能在这里测。不从包入口再导出。
 */

/**
 * Opus 的 `CodecPrivate`（WebM 里的 `OpusHead`，19 字节）。
 *
 * `webm-muxer` 在收到带 `decoderConfig` 的音频块时，会拿 `description` 去写 CodecPrivate；
 * **`description` 缺失时它不是跳过，而是直接读 `.byteLength` 抛 TypeError**。
 * Chrome 的 `AudioEncoder` 一般会给，但规范上 opus 并不要求 extradata——换浏览器/换版本就可能没有。
 * 所以缺了我们自己拼一份：宁可给一份标准 OpusHead，也不要让导出因为一个空字段整单失败。
 *
 * pre-skip 取 312 个采样点（48k 下约 6.5ms，libopus 的典型 lookahead）。
 */
const OPUS_HEAD_LENGTH = 19;
const OPUS_PRE_SKIP_SAMPLES = 312;
function opusHead(numberOfChannels: number, sampleRate: number): Uint8Array {
  const head = new Uint8Array(OPUS_HEAD_LENGTH);
  // "OpusHead"
  head.set([0x4f, 0x70, 0x75, 0x73, 0x48, 0x65, 0x61, 0x64], 0);
  const view = new DataView(head.buffer);
  head[8] = 1; // version
  head[9] = numberOfChannels;
  view.setUint16(10, OPUS_PRE_SKIP_SAMPLES, true);
  view.setUint32(12, sampleRate, true);
  view.setInt16(16, 0, true); // output gain
  head[18] = 0; // mapping family
  return head;
}

export const createWebmMuxer: ExportMuxerFactory = ({
  codec,
  width,
  height,
  frameRate,
  durationMs,
  audio,
}) => {
  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    type: "webm",
    video: { codec, width, height, frameRate },
    // 只在有音轨时加：`audio` 写成恒等配置会让容器永远带一条空轨
    ...(audio === undefined
      ? {}
      : {
          audio: {
            codec: audio.codec,
            sampleRate: audio.sampleRate,
            numberOfChannels: audio.numberOfChannels,
          },
        }),
  });
  // 复刻库自己的算法（`Math.floor(chunk.timestamp / 1e3)` 取**所有轨**的最大值）：
  // 回写时要用它确认"现值确实是库算出来的那个"，而不是靠猜。单位毫秒。
  //
  // 注意"所有轨"：`T46` 之前只有视频轨，取视频末帧就够；加了音轨之后，库算的是
  // `max(视频末帧, 音频末帧)`。只盯视频会让锁校验失败——这正是加音轨后第一次真机
  // 导出的报错（`命中 0 处`），因为库写的是 5000 而我们拿 4967 去比。
  let lastChunkMs = 0;
  return {
    addVideoChunk(chunk, meta) {
      lastChunkMs = Math.max(lastChunkMs, Math.floor(chunk.timestamp / 1e3));
      muxer.addVideoChunk(chunk, meta);
    },
    addAudioChunk(chunk, meta) {
      lastChunkMs = Math.max(lastChunkMs, Math.floor(chunk.timestamp / 1e3));
      const config = meta?.decoderConfig;
      const hasDescription = config?.description !== undefined;
      if (audio !== undefined && (config === undefined || !hasDescription)) {
        // 缺 CodecPrivate 时库会崩（读 undefined.byteLength），这里补齐再交
        muxer.addAudioChunk(chunk, {
          ...meta,
          decoderConfig: {
            codec: "A_OPUS",
            sampleRate: audio.sampleRate,
            numberOfChannels: audio.numberOfChannels,
            description: opusHead(audio.numberOfChannels, audio.sampleRate),
          },
        });
        return;
      }
      muxer.addAudioChunk(chunk, meta);
    },
    finalize() {
      muxer.finalize();
    },
    toArrayBuffer() {
      const buffer = target.buffer;
      // ArrayBufferTarget 在 finalize 里把 buffer 换成一块恰好大小的新缓冲，
      // 之后 getter 返回的是同一个引用，所以这里的就地改写会进最终产物
      writeWebmDuration(buffer, lastChunkMs, durationMs);
      return buffer;
    },
  };
};

const createWebCodecsFrame: ExportVideoFrameFactory = (source, init) =>
  new VideoFrame(source, { timestamp: init.timestamp, duration: init.duration });

export async function exportVideo(doc: Doc, options: ExportVideoOptions): Promise<ExportResult> {
  const { fps, width, height, bitrate } = options;
  const duration = totalDuration(doc);
  // 帧序唯一来源：与 renderToCanvas 内部同一个纯函数，本文件只读不重算
  const frames = planFrames({ duration, fps });
  // 关键帧间隔：每 fps*2 帧一次（§5 A 案）
  const keyFrameInterval = Math.max(1, Math.floor(fps * 2));

  // 容器先定：它决定音轨编什么（Opus / AAC）、封装器是谁、视频编码串是什么。
  // 放在一切之前，是因为音轨要按容器选编码器——先把音频做完再发现"其实是 MP4"就得重编一遍。
  const requestedFormat: ExportFormatRequest = options.format ?? "auto";
  const probe = options.probeFormat ?? probeExportFormat;
  // 只在 auto 时问运行时：强指容器是诊断/e2e 的口子，探测结果对它没有话语权，
  // 那就别去问——问了还会让"钉死容器"的用例看起来像在赌探测结果
  const support: ExportFormatSupport =
    requestedFormat === "auto"
      ? await probe({
          width,
          height,
          framerate: fps,
          bitrate,
          sampleRate: AUDIO_SAMPLE_RATE,
          numberOfChannels: AUDIO_CHANNELS,
        })
      : { codec: null, aac: false };
  const choice = chooseContainer(support, requestedFormat);
  const container: ExportContainer = choice.container;
  const videoCodec = container === "mp4" ? (choice.codec ?? "avc1.42E01E") : "vp8";
  const audioCodec: AudioCodec = container === "mp4" ? "aac" : "opus";

  const scheduler = createExportScheduler(options.scheduler);
  const controller = new AbortController();
  const forwardAbort = (): void => {
    scheduler.cancel();
    controller.abort();
  };
  options.signal?.addEventListener("abort", forwardAbort);
  // 入参已经中断时事件不会再触发：得手动把状态同步过来，否则会白跑一整轮
  if (options.signal?.aborted === true) forwardAbort();

  // 音轨先做：混音 + 编码是纯计算，失败要能在建 muxer 之前定下来（muxer 一旦带 audio 配置就收不回去）
  let audioTrack: RenderedAudioTrack | null = null;
  let audioReason: string | null = null;
  if (options.audio !== undefined) {
    try {
      audioTrack = await renderAudioTrack(options.audio.clips, duration, {
        ...(options.audio.fetchBytes === undefined ? {} : { fetchBytes: options.audio.fetchBytes }),
        ...(options.audio.resolveSrc === undefined ? {} : { resolveSrc: options.audio.resolveSrc }),
        ...(options.audio.sampleRate === undefined ? {} : { sampleRate: options.audio.sampleRate }),
        ...(options.audio.numberOfChannels === undefined
          ? {}
          : { numberOfChannels: options.audio.numberOfChannels }),
        ...(options.audio.chunkMs === undefined ? {} : { chunkMs: options.audio.chunkMs }),
        ...(options.audio.createContext === undefined ? {} : { createContext: options.audio.createContext }),
        ...(options.audio.createEncoder === undefined ? {} : { createEncoder: options.audio.createEncoder }),
        ...(options.audio.createAudioData === undefined
          ? {}
          : { createAudioData: options.audio.createAudioData }),
        // 容器决定音频编码：MP4 里放 AAC，WebM 里放 Opus
        codec: audioCodec,
      });
    } catch (reason) {
      // 整条放弃并记原因：跳过一个 cue 继续会产出音画错位却看不出来的片子
      audioReason =
        reason instanceof AudioTrackUnavailableError
          ? reason.message
          : `音轨准备失败：${reason instanceof Error ? reason.message : String(reason)}`;
      audioTrack = null;
    }
  }

  const muxerFactory = options.createMuxer ?? (container === "mp4" ? createMp4Muxer : createWebmMuxer);
  const muxer = muxerFactory({
    container,
    codec: container === "mp4" ? "AVC" : "V_VP8",
    width,
    height,
    frameRate: fps,
    durationMs: duration,
    ...(audioTrack === null
      ? {}
      : {
          audio: {
            codec: (container === "mp4" ? "AAC" : "A_OPUS") as "AAC" | "A_OPUS",
            sampleRate: audioTrack.sampleRate,
            numberOfChannels: audioTrack.numberOfChannels,
          },
        }),
  });

  // 封装器不收音轨时不能假装有：把结论改成"没有"，原因写明
  if (audioTrack !== null && muxer.addAudioChunk === undefined) {
    audioReason = "封装器不支持音轨（addAudioChunk 未实现）";
    audioTrack = null;
  }

  // 音频块按时间戳与视频交错写入：先攒着，每编完一帧就把"到这一帧时刻为止"的音频块灌进去，
  // 保证封装器看到的时间戳整体单调（webm-muxer 按到达顺序切 cluster）
  const audioChunks = audioTrack?.chunks ?? [];
  const addAudio = muxer.addAudioChunk;
  let audioCursor = 0;
  const flushAudioUntil = (limitUs: number): void => {
    if (addAudio === undefined) return;
    while (audioCursor < audioChunks.length) {
      const item = audioChunks[audioCursor];
      if (item === undefined || item.chunk.timestamp > limitUs) break;
      const chunk = item.chunk as unknown as EncodedAudioChunk;
      if (item.meta === undefined) addAudio.call(muxer, chunk);
      else addAudio.call(muxer, chunk, item.meta as unknown as EncodedAudioChunkMetadata);
      audioCursor += 1;
    }
  };
  // 用数组收异步回调写进来的值：不用 let + null，避免类型被控制流收窄成 null
  const encoderErrors: Error[] = [];
  const reportedCounters: OffscreenVideoCounters[] = [];
  const encoder = (options.createEncoder ?? createWebCodecsEncoder)({
    config: {
      codec: videoCodec as "vp8" | `avc1.${string}`,
      width,
      height,
      bitrate,
      framerate: fps,
      ...(container === "mp4" ? { avc: { format: "avc" as const } } : {}),
    },
    output: (chunk, meta) => {
      muxer.addVideoChunk(chunk, meta);
    },
    error: (reason) => {
      encoderErrors.push(reason);
    },
  });
  const createVideoFrame = options.createVideoFrame ?? createWebCodecsFrame;

  let cursor = 0;
  let bitmapsClosed = 0;
  let backpressureWaits = 0;
  let encodeFailures = 0;

  const onFrame: FrameSink = async (t, bitmap) => {
    try {
      if (scheduler.poll()) {
        // 取消：这一帧的位图已经在本函数手上（finally 会关掉），但不再喂编码器
        controller.abort();
        return;
      }

      const index = cursor;
      cursor += 1;
      const planned = frames[index];
      if (planned !== t) {
        throw new Error(
          `导出失败：第 ${index} 帧的 t=${t}ms 与 planFrames 给的 ${String(planned)}ms 不同源，帧序不许有两套`,
        );
      }

      const endMs = frames[index + 1] ?? duration;
      const frame = createVideoFrame(bitmap, {
        // B5：时间戳只由帧点决定（微秒），与 planFrames 的取整同源
        timestamp: t * 1000,
        duration: Math.max(0, (endMs - t) * 1000),
      });
      try {
        while (encoder.queueSize >= BACKPRESSURE_QUEUE_LIMIT) {
          backpressureWaits += 1;
          await new Promise<void>((resolve) => {
            setTimeout(resolve, BACKPRESSURE_POLL_MS);
          });
        }
        const accepted = encoder.encode(frame, { keyFrame: index % keyFrameInterval === 0 });
        if (!accepted) {
          scheduler.frameDropped();
          encodeFailures += 1;
          throw new Error(`导出失败：编码器拒收第 ${index} 帧（t=${t}ms）`);
        }
        scheduler.frameEncoded();
        flushAudioUntil(t * 1000);
      } finally {
        frame.close();
      }
    } finally {
      // B11：位图所有权在 onFrame，恰好 close 一次
      bitmap.close();
      bitmapsClosed += 1;
    }
  };

  scheduler.begin(frames.length);

  try {
    await renderToCanvas(
      doc,
      {
        width,
        height,
        dpr: EXPORT_DPR,
        fps,
        resolveFrame: options.resolveFrame,
        ...(options.resolveAsset === undefined ? {} : { resolveAsset: options.resolveAsset }),
        signal: controller.signal,
        ...(options.video === undefined
          ? {}
          : {
              video: {
                ...options.video,
                onCounters: (counters) => {
                  reportedCounters.push(counters);
                  options.video?.onCounters?.(counters);
                },
              },
            }),
      },
      onFrame,
    );

    if (controller.signal.aborted) {
      scheduler.cancel();
      throw new ExportCancelledError();
    }
    const failure = encoderErrors[0];
    if (failure !== undefined) {
      encodeFailures += 1;
      throw failure;
    }

    flushAudioUntil(Number.POSITIVE_INFINITY);
    scheduler.beginFlush();
    await encoder.flush();
    const afterFlush = encoderErrors[0];
    if (afterFlush !== undefined) {
      encodeFailures += 1;
      throw afterFlush;
    }
    muxer.finalize();
    const buffer = muxer.toArrayBuffer();
    scheduler.finish();

    const progress = scheduler.progress();
    if (progress.phase !== "done") {
      throw new Error(`导出失败：${progress.reason ?? "帧数对不上"}`);
    }

    const videoCounters = reportedCounters[0];
    const mimeType = container === "mp4" ? EXPORT_MP4_MIME_TYPE : EXPORT_MIME_TYPE;
    return {
      blob: new Blob([buffer], { type: mimeType }),
      mimeType,
      container,
      videoCodec,
      formatReason: choice.reason,
      framesTotal: frames.length,
      framesEncoded: progress.framesEncoded,
      durationMs: duration,
      encoder: "webcodecs",
      counters: {
        selfBuilt: videoCounters?.adapter.selfBuilt ?? 0,
        missed: videoCounters?.adapter.missed ?? 0,
        backpressureWaits,
        encodeFailures,
        bitmapsClosed,
      },
      audio: {
        included: audioTrack !== null,
        reason: audioTrack !== null ? null : (audioReason ?? "未提供音轨输入"),
        chunks: audioChunks.length,
      },
      progress,
    };
  } catch (error) {
    scheduler.fail(error instanceof Error ? error.message : String(error));
    throw error;
  } finally {
    options.signal?.removeEventListener("abort", forwardAbort);
    encoder.close();
  }
}
