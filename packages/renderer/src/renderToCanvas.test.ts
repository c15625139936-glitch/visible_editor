/**
 * renderToCanvas 用例（X07 验收）。
 *
 * node 环境、不引 jsdom：被注入替身的只有"标记 → 位图"这一步（paintFrame），
 * 建树与序列化入参仍然真跑——renderToStaticMarkup 在 node 里就能出字符串，
 * 所以未知类型兜底、素材解析次数这些结论都落在真实代码路径上。
 *
 * resolveFrame 用 @repo/engine 的 locateFrame + resolveScene 组装，
 * 与导出宿主的生产接线一模一样（engine 只在 devDependencies 里，产物无运行时边）。
 */
import { afterEach, describe, expect, it } from "vitest";
import { locateFrame, resolveScene } from "@repo/engine";
import { createElement } from "@repo/element-spec";
import { SCHEMA_VERSION } from "@repo/schema";
import type { Doc, Element, Scene } from "@repo/schema";
import {
  renderToCanvas,
  setPaintFrameForTests,
  type PaintInput,
  type ResolveFrame,
} from "./renderToCanvas";
import { planFrames } from "./frames";

/** 全局毫秒 → 命中场景 + 快照。宿主侧那段接线示例的可执行版本 */
const resolveFrame: ResolveFrame = (doc, t) => {
  const frame = locateFrame(doc, t);
  if (frame === null) return null;
  const scene = doc.scenes[frame.sceneIndex];
  if (scene === undefined) return null;
  return { scene, snapshot: resolveScene(scene, frame.localT) };
};

/**
 * node 里没有 ImageBitmap：renderToCanvas 只用到 close()（中断丢弃那一路），
 * 其余字段不参与逻辑，因此用最小替身。
 */
function fakeBitmap(): ImageBitmap {
  return { close: () => undefined } as unknown as ImageBitmap;
}

function makeScene(id: string, elements: readonly Element[]): Scene {
  return {
    id,
    name: `场景 ${id}`,
    duration: 100,
    background: "#FFFFFF",
    elements: [...elements],
    audio: [],
    animations: [],
  };
}

function makeDoc(scenes: readonly Scene[]): Doc {
  return {
    version: SCHEMA_VERSION,
    id: "doc-1",
    title: "导出用例",
    canvas: { width: 1920, height: 1080, background: "#FFFFFF", fps: 30 },
    scenes: [...scenes],
  };
}

/** 一条 image ×2 + 一条 video（带 poster），全部覆盖整段场景 */
function mediaDoc(): Doc {
  const inScene = { timing: { start: 0, duration: 100 } };
  return makeDoc([
    makeScene("s1", [
      createElement("image", { src: "https://cdn.test/a.png", alt: "A", ...inScene }, { id: "img-a" }),
      createElement("image", { src: "https://cdn.test/b.png", alt: "B", ...inScene }, { id: "img-b" }),
      createElement(
        "video",
        {
          src: "https://cdn.test/clip.mp4",
          poster: "https://cdn.test/poster.jpg",
          ...inScene,
        },
        { id: "vid-1" },
      ),
    ]),
  ]);
}

afterEach(() => {
  setPaintFrameForTests(null);
});

describe("renderToCanvas", () => {
  it("onFrame 串行 await，慢回调期间不重入（并发恒为 1）", async () => {
    const doc = makeDoc([makeScene("s1", [createElement("text", { text: "甲", timing: { start: 0, duration: 100 } }, { id: "t1" })])]);
    const paintCalls: PaintInput[] = [];
    setPaintFrameForTests(async (input) => {
      paintCalls.push(input);
      return fakeBitmap();
    });

    let inFlight = 0;
    let maxConcurrent = 0;
    const seen: number[] = [];
    await renderToCanvas(
      doc,
      { width: 1920, height: 1080, dpr: 1, fps: 25, resolveFrame },
      async (t) => {
        inFlight += 1;
        maxConcurrent = Math.max(maxConcurrent, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 100));
        seen.push(t);
        inFlight -= 1;
      },
    );

    expect(maxConcurrent).toBe(1);
    expect(seen).toEqual(planFrames({ duration: 100, fps: 25 }));
    expect(paintCalls).toHaveLength(seen.length);
    // 光栅化入参就是导出档位：逻辑尺寸 + dpr，逐帧一致
    expect(paintCalls[0]).toMatchObject({ width: 1920, height: 1080, dpr: 1 });
    // 每帧都是完整的场景树（只有 data-local-t 逐帧不同）
    expect(paintCalls.every((input) => input.markup.includes('data-role="scene"'))).toBe(true);
  });

  it("signal 置位后不再回调，且不再为新帧取位图", async () => {
    const doc = mediaDoc();
    const controller = new AbortController();
    let paintCount = 0;
    setPaintFrameForTests(async () => {
      paintCount += 1;
      return fakeBitmap();
    });

    const seen: number[] = [];
    await renderToCanvas(
      doc,
      { width: 640, height: 360, dpr: 2, fps: 25, resolveFrame, signal: controller.signal },
      async (t) => {
        seen.push(t);
        if (seen.length === 2) controller.abort();
      },
    );

    // 3 帧的序列在第 2 帧后被截断
    expect(seen).toHaveLength(2);
    expect(paintCount).toBe(2);
  });

  it("每个唯一素材 URL 只解析一次，且解析结果进入标记", async () => {
    const doc = mediaDoc();
    const calls: string[] = [];
    const markups: string[] = [];
    setPaintFrameForTests(async (input) => {
      markups.push(input.markup);
      return fakeBitmap();
    });

    await renderToCanvas(
      doc,
      {
        width: 1280,
        height: 720,
        dpr: 1,
        fps: 25,
        resolveFrame,
        resolveAsset: (url) => {
          calls.push(url);
          return `local/${url.split("/").pop() ?? url}`;
        },
      },
      async () => undefined,
    );

    // 3 帧 × 3 个素材，但去重后只有 4 个唯一 URL（含 poster）
    expect(calls).toEqual([
      "https://cdn.test/a.png",
      "https://cdn.test/b.png",
      "https://cdn.test/clip.mp4",
      "https://cdn.test/poster.jpg",
    ]);
    expect(markups).toHaveLength(3);
    expect(markups[0]).toContain('src="local/a.png"');
    expect(markups[0]).toContain('src="local/clip.mp4"');
    expect(markups[0]).toContain('poster="local/poster.jpg"');
    // 原始 URL 不再出现在标记里
    expect(markups[0]).not.toContain("https://cdn.test/a.png");
  });

  it("未知 type 在导出路径上同样走灰块，不抛错", async () => {
    const rogue = {
      ...createElement("text", { text: "来自新版本", timing: { start: 0, duration: 100 } }, { id: "rogue-1" }),
      type: "unknown",
    } as unknown as Element;
    const doc = makeDoc([makeScene("s1", [rogue])]);
    const markups: string[] = [];
    setPaintFrameForTests(async (input) => {
      markups.push(input.markup);
      return fakeBitmap();
    });

    const seen: number[] = [];
    await expect(
      renderToCanvas(
        doc,
        { width: 1920, height: 1080, dpr: 1, fps: 25, resolveFrame },
        async (t) => {
          seen.push(t);
        },
      ),
    ).resolves.toBeUndefined();

    expect(markups).toHaveLength(3);
    expect(markups[0]).toContain("data-element-type=\"unknown\"");
    expect(markups[0]).toContain("未知元素：unknown");
    expect(seen).toHaveLength(3);
  });

  it("导出尺寸进 canvas，标记里的像素随之缩放", async () => {
    const doc = makeDoc([
      makeScene("s1", [
        createElement(
          "shape",
          { shape: "rect", fill: "#FF0000", transform: { x: 0, y: 0, width: 0.5, height: 0.5, rotation: 0 }, timing: { start: 0, duration: 100 } },
          { id: "sh-1" },
        ),
      ]),
    ]);
    const markups: string[] = [];
    setPaintFrameForTests(async (input) => {
      markups.push(input.markup);
      return fakeBitmap();
    });

    await renderToCanvas(
      doc,
      { width: 960, height: 540, dpr: 2, fps: 25, resolveFrame },
      async () => undefined,
    );

    // 逻辑尺寸 960 → 0.5 宽的元素占 480px（dpr 只放大位图，不改逻辑坐标）
    expect(markups[0]).toContain("width:480px");
    expect(markups[0]).toContain("width:960px");
    expect(markups[0]).toContain("height:540px");
  });
});
