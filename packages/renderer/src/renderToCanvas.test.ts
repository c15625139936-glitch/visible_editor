/**
 * renderToCanvas 用例（X07 验收）。
 *
 * node 环境、不引 jsdom：被注入替身的只有"标记 → 位图"这一步（paintFrame），
 * 建树与序列化入参仍然真跑——renderToStaticMarkup 在 node 里就能出字符串，
 * 所以未知类型兜底、素材解析次数这些结论都落在真实代码路径上。
 *
 * resolveFrame 用 @repo/engine 的 locateFrame + resolveScene 组装，宿主侧接线
 * 一模一样（CHG-017：文档由宿主柯里化绑好，resolver 只收 t；engine 只在
 * devDependencies 里，产物无运行时边）。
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

/**
 * 全局毫秒 → 命中场景 + 快照。文档在工厂里绑好（宿主柯里化的可执行版本）；
 * 传 getter 的形式的唯用途是让同一个 resolver 实例服务多个 doc（串味用例）。
 */
function makeResolveFrame(docOrGetter: Doc | (() => Doc)): ResolveFrame {
  const get = typeof docOrGetter === "function" ? docOrGetter : () => docOrGetter;
  return (t) => {
    const doc = get();
    const frame = locateFrame(doc, t);
    if (frame === null) return null;
    const scene = doc.scenes[frame.sceneIndex];
    if (scene === undefined) return null;
    return { scene, snapshot: resolveScene(scene, frame.localT) };
  };
}

/**
 * node 里没有 ImageBitmap：renderToCanvas 只用到 close()（中断丢弃那一路），
 * 其余字段不参与逻辑。传 input 时按"位图 = 逻辑尺寸 · dpr"填上宽高，
 * 供空帧用例断言导出档确实递到了光栅化那一步。
 */
function fakeBitmap(input?: PaintInput): ImageBitmap {
  return {
    width: input ? input.width * input.dpr : 0,
    height: input ? input.height * input.dpr : 0,
    close: () => undefined,
  } as unknown as ImageBitmap;
}

function makeScene(id: string, elements: readonly Element[], background = "#FFFFFF"): Scene {
  return {
    id,
    name: `场景 ${id}`,
    duration: 100,
    background,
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
      { width: 1920, height: 1080, dpr: 1, fps: 25, resolveFrame: makeResolveFrame(doc) },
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
      { width: 640, height: 360, dpr: 2, fps: 25, resolveFrame: makeResolveFrame(doc), signal: controller.signal },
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
        resolveFrame: makeResolveFrame(doc),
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
        { width: 1920, height: 1080, dpr: 1, fps: 25, resolveFrame: makeResolveFrame(doc) },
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
      { width: 960, height: 540, dpr: 2, fps: 25, resolveFrame: makeResolveFrame(doc) },
      async () => undefined,
    );

    // 逻辑尺寸 960 → 0.5 宽的元素占 480px（dpr 只放大位图，不改逻辑坐标）
    expect(markups[0]).toContain("width:480px");
    expect(markups[0]).toContain("width:960px");
    expect(markups[0]).toContain("height:540px");
  });

  it("resolver 返回 null 时画同尺寸空帧：不丢帧，位图尺寸照旧", async () => {
    const doc = makeDoc([
      makeScene("s1", [
        createElement("text", { text: "甲", timing: { start: 0, duration: 100 } }, { id: "t1" }),
      ]),
    ]);
    const base = makeResolveFrame(doc);
    // 只在第 2 帧（t=40）求不出内容
    const resolveFrame: ResolveFrame = (t) => (t === 40 ? null : base(t));

    const inputs: PaintInput[] = [];
    setPaintFrameForTests(async (input) => {
      inputs.push(input);
      return fakeBitmap(input);
    });

    const seen: { t: number; width: number; height: number }[] = [];
    await renderToCanvas(
      doc,
      { width: 640, height: 360, dpr: 2, fps: 25, resolveFrame },
      async (t, bitmap) => {
        seen.push({ t, width: bitmap.width, height: bitmap.height });
      },
    );

    const plan = planFrames({ duration: 100, fps: 25 });
    // 不丢帧：null 那一帧仍回调一次，帧序与时间戳完全对齐 planFrames
    expect(seen.map((frame) => frame.t)).toEqual(plan);
    expect(inputs).toHaveLength(plan.length);
    // 空帧只有一张，且走的是同一个 paintFrame 路径
    expect(inputs.filter((input) => input.markup.includes('data-role="empty-frame"'))).toHaveLength(1);
    expect(inputs[1]?.markup).toContain("width:640px");
    expect(inputs[1]?.markup).toContain("height:360px");
    expect(inputs[1]?.markup).toContain("background-color:#FFFFFF");
    expect(inputs[1]?.markup).not.toContain("data-role=\"scene\"");
    expect(inputs[0]?.markup).toContain('data-role="scene"');
    // 位图尺寸始终 = 逻辑尺寸 · dpr，空帧也不例外
    expect(seen.every((frame) => frame.width === 1280 && frame.height === 720)).toBe(true);
  });

  it("去掉 doc 入参后，同一 resolver 实例服务两个 doc 不串味", async () => {
    const docA = makeDoc([
      makeScene("sa", [createElement("text", { text: "A", timing: { start: 0, duration: 100 } }, { id: "ta" })], "#FF0000"),
    ]);
    const docB = makeDoc([
      makeScene("sb", [createElement("text", { text: "B", timing: { start: 0, duration: 100 } }, { id: "tb" })], "#00FF00"),
    ]);

    // 宿主把"当前文档"放在可变引用里，一个 resolver 实例跑完两份文档
    let bound: Doc = docA;
    const shared = makeResolveFrame(() => bound);

    const markups: string[] = [];
    setPaintFrameForTests(async (input) => {
      markups.push(input.markup);
      return fakeBitmap(input);
    });

    await renderToCanvas(docA, { width: 640, height: 360, dpr: 1, fps: 25, resolveFrame: shared }, async () => undefined);
    const runA = markups.splice(0);

    bound = docB;
    await renderToCanvas(docB, { width: 640, height: 360, dpr: 1, fps: 25, resolveFrame: shared }, async () => undefined);
    const runB = markups.splice(0);

    expect(runA).toHaveLength(3);
    expect(runB).toHaveLength(3);
    expect(runA.every((markup) => markup.includes('data-scene-id="sa"'))).toBe(true);
    expect(runA.every((markup) => !markup.includes("sb") && !markup.includes(">B<"))).toBe(true);
    expect(runB.every((markup) => markup.includes('data-scene-id="sb"'))).toBe(true);
    expect(runB.every((markup) => !markup.includes("sa") && !markup.includes(">A<"))).toBe(true);
    // 场景背景也跟着走，进一步排除"拿错了 scene 对象"
    expect(runA[0]).toContain("background-color:#FF0000");
    expect(runB[0]).toContain("background-color:#00FF00");
  });
});
