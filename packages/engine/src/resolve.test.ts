/**
 * resolve 的静态帧契约用例（T02 验收）。
 * 固定夹具直接构造 schema 类型的字面量——engine 不引入 zod，
 * 用例也不做 parse，只保证"类型正确 + 求值行为正确"。
 */
import { describe, expect, it } from "vitest";
import { SCHEMA_VERSION } from "@repo/schema";
import type { Doc, Element, Scene } from "@repo/schema";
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
 * 并挂一条 x 动画轨，用来验证 T02 确实忽略插值（props 恒空）。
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

describe("resolveScene（静态帧）", () => {
  it("t=0 返回全部元素，按 zIndex 稳定排序、相同 z 保持文档顺序", () => {
    const snapshot = resolveScene(scene, 0);
    expect(snapshot.elements).toHaveLength(3);
    expect(snapshot.elements.map((r) => r.element.id)).toEqual(["a", "c", "b"]);
    expect(snapshot.elements.every((r) => r.visible)).toBe(true);
    // 动画轨被忽略：即使 a 挂着 x 轨，覆盖表仍为空
    expect(snapshot.elements.map((r) => r.props)).toEqual([{}, {}, {}]);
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
