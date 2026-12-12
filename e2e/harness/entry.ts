/**
 * T39：frame-harness 的打包入口。
 * 把 X07 的 renderToCanvas 接到 fixtures/frame-harness.html 的窗口契约上：
 * 文档是一份 100ms 单场景（LIMITS.minSceneMs 恰好为 100，@25fps 得 3 帧）；
 * 求值走 engine 的 locateFrame + resolveScene —— renderer 本身不依赖 engine，
 * 这一层由宿主（本入口）来绑。
 */
import { parseDoc, type Doc } from "@repo/schema";
import { locateFrame, resolveScene } from "@repo/engine";
import { renderToCanvas, type FrameTarget } from "@repo/renderer";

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

const api = {
  status: "ready" as const,
  liveObjectUrls: 0,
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
