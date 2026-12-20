/**
 * `makeLayersFor` 用例（T32 / CHG-041）。
 *
 * 盯的是**时间语义**：`layerStartMs` 必须是全局毫秒。写成场景相对时间是这份换算
 * 最容易犯的错，而且预览与导出各写一遍时两边都可能"看起来对"——所以这里用多场景
 * 文档，把累加量摆成不可能被巧合覆盖的数（3000 + 4000 + 400 ≠ 400 ≠ 4400）。
 *
 * 快照是手写的（`visible` 直接给），为的是把"筛选"这条行为单独测出来，
 * 不把 engine 求值和换算捆在一条断言里。
 */
import { describe, expect, it } from "vitest";
import { createElement } from "@repo/element-spec";
import { SCHEMA_VERSION } from "@repo/schema";
import type { Doc, Element, Scene } from "@repo/schema";
import type { RenderedElement, RenderSnapshot } from "../SceneRenderer";
import { makeLayersFor } from "./layers";

const TRANSFORM = { x: 0.1, y: 0.1, width: 0.5, height: 0.28125, rotation: 0 };

function video(id: string, start: number, zIndex: number): Element {
  return createElement(
    "video",
    {
      // schema 里 src 是 z.url()，相对路径过不了校验
      src: `https://cdn.example.com/media/${id}.webm`,
      transform: TRANSFORM,
      timing: { start, duration: 2000 },
      zIndex,
    },
    { id },
  );
}

function text(id: string): Element {
  return createElement(
    "text",
    { text: "甲", transform: TRANSFORM, timing: { start: 0, duration: 1000 } },
    { id },
  );
}

/** 一个可见层条目 */
function on(element: Element): RenderedElement {
  return { element, visible: true, props: {} };
}

/** 一个被时间区间挡掉的层条目 */
function off(element: Element): RenderedElement {
  return { element, visible: false, props: {} };
}

/** 三个场景，全局起点分别是 0 / 3000 / 7000 */
function makeDoc(): Doc {
  const scene = (id: string, duration: number): Scene => ({
    id,
    name: `场景 ${id}`,
    duration,
    background: "#FFFFFF",
    elements: [],
    audio: [],
    animations: [],
  });
  return {
    version: SCHEMA_VERSION,
    id: "doc-layers",
    title: "层清单用例",
    canvas: { width: 1920, height: 1080, background: "#FFFFFF", fps: 30 },
    scenes: [scene("s1", 3000), scene("s2", 4000), scene("s3", 5000)],
  };
}

/** 取 doc 里第 sceneIndex 个场景 + 手写快照，凑成 layersFor 的 target */
function targetAt(doc: Doc, sceneIndex: number, elements: readonly RenderedElement[]) {
  const scene = doc.scenes[sceneIndex];
  if (scene === undefined) throw new Error(`没有第 ${String(sceneIndex)} 个场景`);
  const snapshot: RenderSnapshot = { localT: 0, elements };
  return { scene, snapshot };
}

describe("makeLayersFor 的素材区间（E-04）", () => {
  /** 带 rate / mediaIn / mediaOut 的视频元素 */
  function videoWith(id: string, extra: Record<string, unknown>): Element {
    return createElement(
      "video",
      {
        src: `https://cdn.example.com/media/${id}.webm`,
        transform: TRANSFORM,
        timing: { start: 0, duration: 2000 },
        ...extra,
      },
      { id },
    );
  }

  it("rate / mediaIn 进层清单，mediaOut 变成 mediaEndMs", () => {
    const doc = makeDoc();
    const layersFor = makeLayersFor(doc);
    const layers = layersFor(
      0,
      targetAt(doc, 0, [on(videoWith("v", { rate: 1.5, mediaIn: 1200, mediaOut: 5000 }))]),
    );

    expect(layers[0]).toMatchObject({ mediaOffsetMs: 1200, rate: 1.5, mediaEndMs: 5000 });
  });

  it("三个字段都不写时：偏移 0、速率 1、清单里没有 mediaEndMs 这个键", () => {
    const doc = makeDoc();
    const layersFor = makeLayersFor(doc);
    const layers = layersFor(0, targetAt(doc, 0, [on(video("v", 0, 1))]));

    expect(layers[0]?.mediaOffsetMs).toBe(0);
    expect(layers[0]?.rate).toBe(1);
    expect(layers[0] !== undefined && "mediaEndMs" in layers[0]).toBe(false);
  });

  it("mediaOut ≤ mediaIn 当没写：驾不过 schema 的老数据不让它变成恒不可画的一层", () => {
    const doc = makeDoc();
    const layersFor = makeLayersFor(doc);
    const layers = layersFor(0, targetAt(doc, 0, [on(videoWith("v", { mediaIn: 2000, mediaOut: 2000 }))]));

    expect(layers[0]?.mediaOffsetMs).toBe(2000);
    expect(layers[0] !== undefined && "mediaEndMs" in layers[0]).toBe(false);
  });

  it("探针偏移与元素的 mediaIn 相加，探针速率覆盖元素速率", () => {
    const doc = makeDoc();
    const layersFor = makeLayersFor(doc, { mediaOffsetMs: 33, rate: 2 });
    const layers = layersFor(0, targetAt(doc, 0, [on(videoWith("v", { rate: 1.5, mediaIn: 1200 }))]));

    // 1200（作者的 in 点）+ 33（探针整体错开），不是 33 直接盖掉 1200
    expect(layers[0]?.mediaOffsetMs).toBe(1233);
    expect(layers[0]?.rate).toBe(2);
  });

  it("mediaOut 为 Infinity 时当没写（schema 会先拒，这里守手写快照）", () => {
    const doc = makeDoc();
    const layersFor = makeLayersFor(doc);
    // createElement 走 schema，Infinity 在 `.int()` 就被拒了；绕开它直接摆一份快照，
    // 钉住换算层的兜底：非有限值绝不能变成 mediaEndMs: Infinity（那会让池永远判可画）。
    const handcrafted = {
      ...video("v", 0, 1),
      mediaIn: 0,
      mediaOut: Number.POSITIVE_INFINITY,
    } as Element;
    const layers = layersFor(0, targetAt(doc, 0, [on(handcrafted)]));

    expect(layers[0] !== undefined && "mediaEndMs" in layers[0]).toBe(false);
  });
});

describe("makeLayersFor 的起点换算", () => {
  it("单场景内：layerStartMs = timing.start，其余字段原样透传", () => {
    const doc = makeDoc();
    const layersFor = makeLayersFor(doc);

    const layers = layersFor(1000, targetAt(doc, 0, [on(video("v1", 400, 3))]));

    expect(layers).toEqual([
      {
        layerId: "v1",
        src: "https://cdn.example.com/media/v1.webm",
        layerStartMs: 400,
        mediaOffsetMs: 0,
        rate: 1,
        zIndex: 3,
      },
    ]);
  });

  it("跨场景：layerStartMs 是全局毫秒（前面场景 duration 累加 + timing.start）", () => {
    const doc = makeDoc();
    const layersFor = makeLayersFor(doc);

    const layers = layersFor(8000, targetAt(doc, 2, [on(video("v3", 400, 1))]));

    // 3000 + 4000 + 400。写成场景相对时间会得到 400，只累加一个场景会得到 4400
    expect(layers[0]?.layerStartMs).toBe(7400);
  });

  it("同一帧多个层各自加自己的 timing.start，不共用一个起点", () => {
    const doc = makeDoc();
    const layersFor = makeLayersFor(doc);

    const layers = layersFor(
      3500,
      targetAt(doc, 1, [on(video("a", 0, 1)), on(video("b", 500, 2)), on(video("c", 1500, 3))]),
    );

    expect(layers.map((layer) => layer.layerStartMs)).toEqual([3000, 3500, 4500]);
    expect(layers.map((layer) => layer.layerId)).toEqual(["a", "b", "c"]);
  });
});

describe("makeLayersFor 的筛选", () => {
  it("非 video 元素与 visible = false 的层都不进清单，顺序按快照", () => {
    const doc = makeDoc();
    const layersFor = makeLayersFor(doc);

    const layers = layersFor(
      0,
      targetAt(doc, 0, [
        on(video("keep-1", 0, 1)),
        off(video("hidden", 100, 2)),
        on(text("txt")),
        on(video("keep-2", 200, 4)),
      ]),
    );

    expect(layers.map((layer) => layer.layerId)).toEqual(["keep-1", "keep-2"]);
  });

  it("没有 video 层时给空清单，而不是 null 或抛错", () => {
    const doc = makeDoc();
    const layersFor = makeLayersFor(doc);
    expect(layersFor(0, targetAt(doc, 0, [on(text("txt"))]))).toEqual([]);
  });
});

describe("makeLayersFor 的口径", () => {
  it("不吃 t：同一个 target 换两个 t，层清单完全一致", () => {
    const doc = makeDoc();
    const layersFor = makeLayersFor(doc);
    const target = targetAt(doc, 1, [on(video("v", 400, 1))]);

    // 媒体时间换算属池的 plan；这里若掺进 t，就是"换算漏了一层"的证据
    expect(layersFor(3200, target)).toEqual(layersFor(6900, target));
  });

  it("探针反证口径：mediaOffsetMs / rate 覆盖到每一层", () => {
    const doc = makeDoc();
    const layersFor = makeLayersFor(doc, { mediaOffsetMs: 33, rate: 2 });

    const layers = layersFor(0, targetAt(doc, 0, [on(video("a", 0, 1)), on(video("b", 100, 2))]));

    expect(layers.map((layer) => [layer.mediaOffsetMs, layer.rate])).toEqual([
      [33, 2],
      [33, 2],
    ]);
  });

  it("场景不在文档里 → 抛错并带上场景 id，不给一张起点算错的清单", () => {
    const doc = makeDoc();
    const layersFor = makeLayersFor(doc);
    const foreign = targetAt(doc, 1, [on(video("v", 0, 1))]);
    const target = { ...foreign, scene: { ...foreign.scene, id: "ghost" } };

    expect(() => layersFor(0, target)).toThrowError(/ghost/);
  });
});
