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
 * 编码走 A 案：WebCodecs `VideoEncoder` + `vp8`，`webm-muxer` 封装（§13.5 实测
 * `avc1.42E01E` 在内嵌 Chromium 148 上 `supported:false`）。`MediaRecorder` 那条退路
 * 没实现——它的帧时间戳由浏览器按墙钟给，慢机器上时长会漂。
 * 封装那一层还得替库补一处元数据（容器总时长，见 `writeWebmDuration`）。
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
const EXPORT_MIME_TYPE = "video/webm";
/** WebM 里 Duration 元素的字节头：ID 0x4489 + size 0x88（8 字节 VINT） */
const DURATION_ELEMENT_PREFIX: readonly number[] = [0x44, 0x89, 0x88];
/** Duration 的值的宽度（float64） */
const FLOAT64_BYTES = 8;

/** 编码器配置。本轮固定 vp8（§13.5 实测），码率固定不做自适应（§10 偏离 5） */
export interface ExportEncoderConfig {
  readonly codec: "vp8";
  readonly width: number;
  readonly height: number;
  readonly bitrate: number;
  readonly framerate: number;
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
  readonly codec: "V_VP8";
  readonly width: number;
  readonly height: number;
  readonly frameRate: number;
  /**
   * 时间轴总长（整数毫秒）。封装器有责任让容器报出的时长等于它——
   * webm-muxer 自己算不出来，见 `writeWebmDuration`。
   */
  readonly durationMs: number;
}

export interface ExportMuxer {
  addVideoChunk(chunk: EncodedVideoChunk, meta?: EncodedVideoChunkMetadata): void;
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
export const createWebmMuxer: ExportMuxerFactory = ({ codec, width, height, frameRate, durationMs }) => {
  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    type: "webm",
    video: { codec, width, height, frameRate },
  });
  // 复刻库自己的算法（`Math.floor(chunk.timestamp / 1e3)` 取最大值）：回写时要用它
  // 确认"现值确实是库算出来的那个"，而不是靠猜。单位毫秒。
  let lastChunkMs = 0;
  return {
    addVideoChunk(chunk, meta) {
      lastChunkMs = Math.max(lastChunkMs, Math.floor(chunk.timestamp / 1e3));
      muxer.addVideoChunk(chunk, meta);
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

  const scheduler = createExportScheduler(options.scheduler);
  const controller = new AbortController();
  const forwardAbort = (): void => {
    scheduler.cancel();
    controller.abort();
  };
  options.signal?.addEventListener("abort", forwardAbort);
  // 入参已经中断时事件不会再触发：得手动把状态同步过来，否则会白跑一整轮
  if (options.signal?.aborted === true) forwardAbort();

  const muxer = (options.createMuxer ?? createWebmMuxer)({
    codec: "V_VP8",
    width,
    height,
    frameRate: fps,
    durationMs: duration,
  });
  // 用数组收异步回调写进来的值：不用 let + null，避免类型被控制流收窄成 null
  const encoderErrors: Error[] = [];
  const reportedCounters: OffscreenVideoCounters[] = [];
  const encoder = (options.createEncoder ?? createWebCodecsEncoder)({
    config: { codec: "vp8", width, height, bitrate, framerate: fps },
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
    return {
      blob: new Blob([buffer], { type: EXPORT_MIME_TYPE }),
      mimeType: EXPORT_MIME_TYPE,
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
