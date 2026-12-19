/**
 * resolve 的静态帧契约用例（T02 验收）。
 * 固定夹具直接构造 schema 类型的字面量——engine 不引入 zod，
 * 用例也不做 parse，只保证"类型正确 + 求值行为正确"。
 */
import { describe, expect, it } from "vitest";
import { SCHEMA_VERSION } from "@repo/schema";
import type { Doc, Element, Scene } from "@repo/schema";
import { ease } from "./easing";
import { locateFrame, resolveScene } from "./resolve";

function makeTextElement(
  id: string,
  zIndex: number,
  timing: { start: number; duration: number },
): Element {
  return {
    id,
    type: "text",
    name: id,
    text: `内容 ${id}`,
    transform: { x: 0.1, y: 0.1, width: 0.6, height: 0.2, rotation: 0 },
    opacity: 1,
    zIndex,
    locked: false,
    timing,
    style: {
      fontSize: 32,
      fontFamily: "system-ui",
      fontWeight: 400,
      color: "#111111",
      align: "left",
      lineHeight: 1.4,
      letterSpacing: 0,
    },
  };
}

/**
 * 场景夹具：文档顺序 b(z=2) / a(z=1) / c(z=1，后半段消失)，
 * 并挂一条 x 动画轨，用来验证 T11 的分段插值与帧外夹平。
 */
const scene: Scene = {
  id: "s1",
  name: "场景一",
  duration: 4000,
  background: "#FFFFFF",
  elements: [
    makeTextElement("b", 2, { start: 0, duration: 4000 }),
    makeTextElement("a", 1, { start: 0, duration: 4000 }),
    makeTextElement("c", 1, { start: 0, duration: 2000 }),
  ],
  audio: [],
  animations: [
    {
      targetId: "a",
      property: "x",
      keyframes: [
        { t: 0, value: 0.1, easing: "linear" },
        { t: 2000, value: 0.5, easing: "linear" },
      ],
    },
  ],
};

const doc: Doc = {
  version: SCHEMA_VERSION,
  id: "doc-1",
  title: "T02 夹具",
  canvas: { width: 1280, height: 720, background: "#FFFFFF", fps: 30 },
  scenes: [scene, { ...scene, id: "s2", duration: 2000, elements: [], animations: [] }],
};

describe("resolveScene（求值 + 插值）", () => {
  it("t=0 返回全部元素，按 zIndex 稳定排序、相同 z 保持文档顺序", () => {
    const snapshot = resolveScene(scene, 0);
    expect(snapshot.elements).toHaveLength(3);
    expect(snapshot.elements.map((r) => r.element.id)).toEqual(["a", "c", "b"]);
    expect(snapshot.elements.every((r) => r.visible)).toBe(true);
    // T11：a 挂着 x 轨，t=0 命中首帧 0.1；c / b 无轨，覆盖表为空
    expect(snapshot.elements.map((r) => r.props)).toEqual([{ x: 0.1 }, {}, {}]);
  });

  it("t 落在场景区间外时全部 visible=false，不抛错且数组形状不变", () => {
    for (const t of [-1, 4000, 9999]) {
      const snapshot = resolveScene(scene, t);
      expect(snapshot.elements).toHaveLength(3);
      expect(snapshot.elements.every((r) => !r.visible)).toBe(true);
    }
    // 场景内但超出元素自身区间：只有 c 隐藏
    const mid = resolveScene(scene, 2500);
    expect(mid.elements.map((r) => [r.element.id, r.visible])).toEqual([
      ["a", true],
      ["c", false],
      ["b", true],
    ]);
  });

  it("T11：区间内插值、帧外夹平、不可见元素不填覆盖表", () => {
    const midT = resolveScene(scene, 1000);
    expect(midT.elements[0]?.props.x).toBeCloseTo(0.3, 12);
    // 末帧之后夹平到末值，不外插
    expect(resolveScene(scene, 3500).elements[0]?.props.x).toBe(0.5);
    // c 在 2500ms 已不可见，不给覆盖表，避免渲染闪末值
    expect(resolveScene(scene, 2500).elements[1]?.props).toEqual({});
  });

  it("T11：段内按左端帧 easing 插值", () => {
    const eased: Scene = {
      ...scene,
      animations: [
        {
          targetId: "a",
          property: "opacity",
          keyframes: [
            { t: 0, value: 0, easing: "easeOut" },
            { t: 1000, value: 1, easing: "linear" },
          ],
        },
      ],
    };
    expect(resolveScene(eased, 200).elements[0]?.props.opacity).toBeCloseTo(
      ease("easeOut", 0.2),
      12,
    );
    expect(resolveScene(eased, 1200).elements[0]?.props.opacity).toBe(1);
  });

  it("同一 t 求值两次结果深比较相等（纯函数）", () => {
    expect(resolveScene(scene, 1500)).toEqual(resolveScene(scene, 1500));
  });
});

describe("locateFrame（三层换算第一层）", () => {
  it("全局毫秒换算为命中场景与场景内毫秒，越界返回 null", () => {
    expect(locateFrame(doc, 0)).toEqual({
      t: 0,
      sceneIndex: 0,
      localT: 0,
      progress: 0,
    });
    expect(locateFrame(doc, 5000)).toEqual({
      t: 5000,
      sceneIndex: 1,
      localT: 1000,
      progress: 0.5,
    });
    // 总长 4000 + 2000 = 6000；到达或超出终点、负数、非整数都是 null
    expect(locateFrame(doc, 6000)).toBeNull();
    expect(locateFrame(doc, -1)).toBeNull();
    expect(locateFrame(doc, 1000.5)).toBeNull();
  });
});

describe("T49 hidden：作者隐藏折进 visible", () => {
  const hiddenElement: Element = {
    ...makeTextElement("h1", 0, { start: 0, duration: 3000 }),
    hidden: true,
  };

  it("在时间区间内但被隐藏 → visible=false，且不采样动画（props 空表）", () => {
    const scene: Scene = {
      id: "s-h",
      name: "隐藏",
      duration: 3000,
      background: "#FFFFFF",
      elements: [hiddenElement],
      audio: [],
      animations: [],
    };
    const snapshot = resolveScene(scene, 0);
    const resolved = snapshot.elements[0];
    expect(resolved?.visible).toBe(false);
    expect(resolved?.props).toEqual({});
  });

  it("hidden=false 与不带该键等价（在区间内就是 visible）", () => {
    const show = { ...hiddenElement, hidden: false };
    const absent = { ...hiddenElement } as Record<string, unknown>;
    delete absent.hidden;
    for (const element of [show, absent as unknown as Element]) {
      const scene: Scene = {
        id: "s-v",
        name: "可见",
        duration: 3000,
        background: "#FFFFFF",
        elements: [element],
        audio: [],
        animations: [],
      };
      expect(resolveScene(scene, 1000).elements[0]?.visible).toBe(true);
    }
  });

  it("元素仍留在快照里（隐藏≠删除），顺序与数量不变", () => {
    const visibleElement = makeTextElement("v1", 1, { start: 0, duration: 3000 });
    const scene: Scene = {
      id: "s-o",
      name: "顺序",
      duration: 3000,
      background: "#FFFFFF",
      elements: [visibleElement, hiddenElement],
      audio: [],
      animations: [],
    };
    const snapshot = resolveScene(scene, 0);
    expect(snapshot.elements.map((r) => r.element.id)).toEqual(["h1", "v1"]);
  });
});

/**
 * T54：`wipe` / `reveal` 不是 Transform 字段，也没有 Element 静态值，
 * 完全靠 resolve 的覆盖表送进渲染器。这里钉住"引擎不认识这两个名字也不需要认识"——
 * sampleTracks 按 property 通用采样，加进枚举就有值，任何白名单过滤都会在渲染侧变成"永远 1"。
 */
describe("T54 wipe / reveal 采样", () => {
  it("wipe / reveal 与 x 一样按关键帧插值", () => {
    const element = makeTextElement("t54", 1, { start: 0, duration: 2000 });
    const scene: Scene = {
      id: "s-t54",
      name: "T54",
      duration: 2000,
      background: "#FFFFFF",
      elements: [element],
      audio: [],
      animations: [
        {
          targetId: "t54",
          property: "wipe",
          keyframes: [
            { t: 0, value: 0, easing: "linear" },
            { t: 1000, value: 1, easing: "linear" },
          ],
        },
        {
          targetId: "t54",
          property: "reveal",
          keyframes: [
            { t: 0, value: 0, easing: "linear" },
            { t: 2000, value: 1, easing: "linear" },
          ],
        },
      ],
    };

    expect(resolveScene(scene, 500).elements[0]?.props.wipe).toBeCloseTo(0.5, 12);
    expect(resolveScene(scene, 500).elements[0]?.props.reveal).toBeCloseTo(0.25, 12);
    // 末帧后夹平，不外插
    expect(resolveScene(scene, 1500).elements[0]?.props.wipe).toBe(1);
  });
});
