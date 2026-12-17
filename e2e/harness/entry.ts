/**
 * T39：frame-harness 的打包入口。
 * 把 X07 的 renderToCanvas 接到 fixtures/frame-harness.html 的窗口契约上：
 * 文档是一份 100ms 单场景（LIMITS.minSceneMs 恰好为 100，@25fps 得 3 帧）；
 * 求值走 engine 的 locateFrame + resolveScene —— renderer 本身不依赖 engine，
 * 这一层由宿主（本入口）来绑。
 */
import { parseDoc, type Doc } from "@repo/schema";
import { locateFrame, resolveScene } from "@repo/engine";
import {
  EXPORT_BACKPRESSURE_POLL_MS,
  EXPORT_BENCH_QUEUE_LIMIT,
  renderFrameAt,
  renderToCanvas,
  type FrameTarget,
} from "@repo/renderer";

const HARNESS_DOC: Doc = parseDoc({
  version: 1,
  id: "x07-harness",
  title: "X07 harness 100ms",
  canvas: { width: 640, height: 360, background: "#FFFFFF", fps: 25 },
  scenes: [{ id: "s1", name: "S1", duration: 100, background: "#FFFFFF" }],
});

const resolveFrame = (t: number): FrameTarget | null => {
  const frame = locateFrame(HARNESS_DOC, t);
  if (frame === null) return null;
  const scene = HARNESS_DOC.scenes[frame.sceneIndex];
  if (scene === undefined) return null;
  return { scene, snapshot: resolveScene(scene, frame.localT) };
};

interface FrameHarnessFrameOptions {
  /** 任意文档的 JSON（走 parseDoc 校验，非法直接抛） */
  readonly doc: unknown;
  /** 目标全局毫秒，整数 */
  readonly t: number;
  readonly width?: number;
  readonly height?: number;
  readonly dpr?: number;
}

interface FrameHarnessFrameResult {
  readonly dataUrl: string;
  readonly width: number;
  readonly height: number;
  readonly t: number;
  readonly visible: number;
}

/**
 * 单帧 PNG 出口（T39-b2）。与 `run` 的区别：文档与 t 都由调用方给，
 * 走的是 `renderFrameAt` —— 与导出同一棵 `<SceneRenderer>` 树、同一套光栅化，
 * 因此播放页截图与这里的 PNG 是可比的。
 */
async function renderFrame(options: FrameHarnessFrameOptions): Promise<FrameHarnessFrameResult> {
  const doc = parseDoc(options.doc);
  const canvas = doc.canvas;
  const width = options.width ?? canvas.width;
  const height = options.height ?? canvas.height;
  const dpr = options.dpr ?? 1;
  let visible = 0;
  const resolveFrame = (t: number): FrameTarget | null => {
    const frame = locateFrame(doc, t);
    if (frame === null) return null;
    const scene = doc.scenes[frame.sceneIndex];
    if (scene === undefined) return null;
    const snapshot = resolveScene(scene, frame.localT);
    visible = snapshot.elements.filter((item) => item.visible).length;
    return { scene, snapshot };
  };

  const bitmap = await renderFrameAt(options.t, { canvas, resolveFrame, width, height, dpr });
  const surface = document.createElement("canvas");
  surface.width = bitmap.width;
  surface.height = bitmap.height;
  const ctx = surface.getContext("2d");
  if (ctx === null) throw new Error("harness 取不到 2D 上下文");
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  return { dataUrl: surface.toDataURL("image/png"), width: surface.width, height: surface.height, t: options.t, visible };
}

interface FrameHarnessRawResult {
  readonly width: number;
  readonly height: number;
  readonly t: number;
  readonly visible: number;
}

/**
 * 只绘制、不编码（T40-b）。
 *
 * 与 `renderFrame` 走同一个 `renderFrameAt`（同一棵 `<SceneRenderer>` 树、同一套光栅化），
 * 唯一差别是不做 `drawImage` 到 2D canvas、不 `toDataURL`：
 * T40 三轮九跑证明 PNG 编码 + GC 主导单帧耗时（180 元素的中位反而低于 120），
 * 所以「绘制」与「绘制 + 编码」必须在同一页面里分开量，差值才是编码成本。
 */
async function renderFrameRaw(options: FrameHarnessFrameOptions): Promise<FrameHarnessRawResult> {
  const doc = parseDoc(options.doc);
  const canvas = doc.canvas;
  const width = options.width ?? canvas.width;
  const height = options.height ?? canvas.height;
  const dpr = options.dpr ?? 1;
  let visible = 0;
  const resolveFrame = (t: number): FrameTarget | null => {
    const frame = locateFrame(doc, t);
    if (frame === null) return null;
    const scene = doc.scenes[frame.sceneIndex];
    if (scene === undefined) return null;
    const snapshot = resolveScene(scene, frame.localT);
    visible = snapshot.elements.filter((item) => item.visible).length;
    return { scene, snapshot };
  };

  const bitmap = await renderFrameAt(options.t, { canvas, resolveFrame, width, height, dpr });
  const size = { width: bitmap.width, height: bitmap.height };
  bitmap.close();
  return { ...size, t: options.t, visible };
}

interface FrameHarnessEncodeOptions {
  /** 任意文档的 JSON（走 parseDoc 校验） */
  readonly doc: unknown;
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  /** 要编码的帧数 */
  readonly count: number;
  readonly bitrate: number;
  /**
   * 预渲染多少个不同画面再轮转复用（默认 12）。
   * 全用同一帧会让编码器把它压成"零残差"，测出来的数字偏乐观；
   * 每帧都重新渲染又会把 `renderFrameRaw` 已经量过的绘制成本再加一遍。
   */
  readonly distinct?: number;
  readonly dpr?: number;
}

interface FrameHarnessEncodeResult {
  readonly frames: number;
  readonly chunks: number;
  readonly bytes: number;
  /** 首帧进编码器 → flush 返回的墙钟总时长 */
  readonly encodeMs: number;
  readonly perFrameMs: number;
  /** 编码器排队峰值：真机上的背压强度 */
  readonly queuePeak: number;
}

/**
 * 排队超过这个数就等它消化：无限堆内存会把编码耗时变成 GC 耗时。
 *
 * **这里用 `EXPORT_BENCH_QUEUE_LIMIT`（16），不是生产导出的 8**：T40-c 的读数里
 * `queuePeak` 到了 82/90，说明 8 在基准里几乎全程触发，每帧都 `setTimeout(4ms)`——
 * 那不是背压，是**人为饿编码器**，量出来的单帧成本里混进了定时器。
 * 16 只放宽测量，不动生产语义。两个数都在 `@repo/renderer` 的 `export-budget.ts` 里，
 * 故意不等，理由见那边文件头。
 */
const ENCODE_QUEUE_LIMIT = EXPORT_BENCH_QUEUE_LIMIT;

/**
 * 真编码成本（T40-c）。
 *
 * T40-b 把「绘制」与「绘制 + PNG」分开了，但两者都不是导出路径的真实成本——
 * 真实导出走 WebCodecs `VideoEncoder` + `webm-muxer`，从不逐帧 PNG。
 * 本函数只做一件事：**用真编码器编码 N 帧并计时**，把"渲染 4~6ms 之外还剩多少"量出来。
 *
 * 口径三条：
 * ① 入参帧是预渲染好的位图轮转复用，绘制成本不混进 `encodeMs`；
 * ② `encode()` 是异步排队的，逐次调用的耗时几乎恒为 0，**不能当单帧成本**；
 *    只有 `flush()` 返回后的总墙钟 / 帧数才有意义；
 * ③ 时间戳按 `i * 1e6 / fps`（与 `planFrames` 同一算式），不读墙钟——否则编码器
 *    会按真实间隔插帧，测出来的就不是"每帧编码成本"。
 */
async function encodeFrames(options: FrameHarnessEncodeOptions): Promise<FrameHarnessEncodeResult> {
  const doc = parseDoc(options.doc);
  const canvas = doc.canvas;
  const width = options.width;
  const height = options.height;
  const dpr = options.dpr ?? 1;
  const fps = options.fps;
  const count = options.count;
  const distinct = Math.max(1, Math.min(options.distinct ?? 12, count));
  const totalMs = doc.scenes.reduce((sum, item) => sum + item.duration, 0);

  const resolveFrameFor = (t: number): FrameTarget | null => {
    const frame = locateFrame(doc, t);
    if (frame === null) return null;
    const scene = doc.scenes[frame.sceneIndex];
    if (scene === undefined) return null;
    return { scene, snapshot: resolveScene(scene, frame.localT) };
  };

  const bitmaps: ImageBitmap[] = [];
  for (let index = 0; index < distinct; index += 1) {
    const t = Math.min(Math.max(totalMs - 1, 0), Math.round((index / distinct) * totalMs));
    bitmaps.push(await renderFrameAt(t, { canvas, resolveFrame: resolveFrameFor, width, height, dpr }));
  }

  let chunks = 0;
  let bytes = 0;
  let queuePeak = 0;
  // 放对象而不是裸 let：属性赋值不受"闭包内赋值"的收窄影响，读完不用再断言
  const failure: { message: string | null } = { message: null };
  const encoder = new VideoEncoder({
    output: (chunk) => {
      chunks += 1;
      bytes += chunk.byteLength;
    },
    // 回调里抛异常会变成 unhandled rejection，只记字符串，flush 之后再抛
    error: (reason) => {
      failure.message = reason.message;
    },
  });
  try {
    encoder.configure({ codec: "vp8", width, height, bitrate: options.bitrate, framerate: fps });
    const startedAt = performance.now();
    for (let index = 0; index < count; index += 1) {
      const bitmap = bitmaps[index % distinct] ?? bitmaps[0];
      if (bitmap === undefined) throw new Error("encodeFrames 没有可用位图");
      const frame = new VideoFrame(bitmap, {
        timestamp: Math.round((index * 1_000_000) / fps),
        duration: Math.round(1_000_000 / fps),
      });
      encoder.encode(frame, { keyFrame: index % fps === 0 });
      frame.close();
      const queue = encoder.encodeQueueSize;
      if (queue > queuePeak) queuePeak = queue;
      if (queue > ENCODE_QUEUE_LIMIT)
        await new Promise((resolve) => setTimeout(resolve, EXPORT_BACKPRESSURE_POLL_MS));
    }
    await encoder.flush();
    const encodeMs = performance.now() - startedAt;
    if (failure.message !== null) throw new Error(`编码器报错：${failure.message}`);
    return {
      frames: count,
      chunks,
      bytes,
      encodeMs,
      perFrameMs: encodeMs / count,
      queuePeak,
    };
  } finally {
    for (const bitmap of bitmaps) bitmap.close();
    if (encoder.state !== "closed") encoder.close();
  }
}

const api = {
  status: "ready" as const,
  liveObjectUrls: 0,
  renderFrame,
  renderFrameRaw,
  encodeFrames,
  async run(options: FrameHarnessRunOptions): Promise<FrameHarnessResult> {
    let created = 0;
    let revoked = 0;
    const originalCreate = URL.createObjectURL.bind(URL);
    const originalRevoke = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = (obj: Blob | MediaSource): string => {
      created += 1;
      return originalCreate(obj);
    };
    URL.revokeObjectURL = (url: string): void => {
      revoked += 1;
      originalRevoke(url);
    };

    const marks: string[] = [];
    const errors: string[] = [];
    let frameCount = 0;
    try {
      await renderToCanvas(
        HARNESS_DOC,
        {
          width: options.width,
          height: options.height,
          dpr: options.dpr,
          fps: options.fps,
          resolveFrame,
          ...(options.signal === undefined ? {} : { signal: options.signal }),
        },
        (t, bitmap) => {
          frameCount += 1;
          marks.push(`${bitmap.width}x${bitmap.height}`);
          bitmap.close();
          options.onEachFrame?.(t);
        },
      );
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error));
    } finally {
      URL.createObjectURL = originalCreate;
      URL.revokeObjectURL = originalRevoke;
      window.__frameHarness.liveObjectUrls = created - revoked;
    }
    return { frameCount, marks, errors };
  },
};

window.__installHarness(api);
