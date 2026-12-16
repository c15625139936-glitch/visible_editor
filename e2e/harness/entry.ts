/**
 * T39：frame-harness 的打包入口。
 * 把 X07 的 renderToCanvas 接到 fixtures/frame-harness.html 的窗口契约上：
 * 文档是一份 100ms 单场景（LIMITS.minSceneMs 恰好为 100，@25fps 得 3 帧）；
 * 求值走 engine 的 locateFrame + resolveScene —— renderer 本身不依赖 engine，
 * 这一层由宿主（本入口）来绑。
 */
import { parseDoc, type Doc } from "@repo/schema";
import { locateFrame, resolveScene } from "@repo/engine";
import { renderFrameAt, renderToCanvas, type FrameTarget } from "@repo/renderer";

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

const api = {
  status: "ready" as const,
  liveObjectUrls: 0,
  renderFrame,
  renderFrameRaw,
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
