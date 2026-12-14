import { describe, expect, it } from "vitest";
import { SCHEMA_VERSION } from "@repo/schema";
import type { Doc, Scene } from "@repo/schema";
import type { KeyframeSelection } from "./intent-commands";
import { keyframeSetEasingCommand, readKeyframeEasing } from "./intent-commands";

function makeText(id: string, start: number): Scene["elements"][number] {
  return {
    id,
    type: "text",
    name: id,
    text: `内容 ${id}`,
    transform: { x: 0.1, y: 0.1, width: 0.6, height: 0.2, rotation: 0 },
    opacity: 1,
    zIndex: 1,
    locked: false,
    timing: { start, duration: 2000 },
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

const sceneOne: Scene = {
  id: "s1",
  name: "空场",
  duration: 2000,
  background: "#FFFFFF",
  elements: [],
  audio: [],
  animations: [],
};

const sceneTwo: Scene = {
  id: "s2",
  name: "第二场",
  duration: 3000,
  background: "#FFFFFF",
  elements: [makeText("e1", 500)],
  audio: [],
  animations: [
    {
      targetId: "e1",
      property: "x",
      keyframes: [
        { t: 0, value: 0.1, easing: "linear" },
        { t: 1000, value: 0.5, easing: "linear" },
      ],
    },
  ],
};

const doc: Doc = {
  version: SCHEMA_VERSION,
  id: "doc-t11b-ui",
  title: "T11-b 映射夹具",
  canvas: { width: 1280, height: 720, background: "#FFFFFF", fps: 30 },
  scenes: [sceneOne, sceneTwo],
};

const selection: KeyframeSelection = {
  sceneId: "s2",
  elementId: "e1",
  property: "x",
  atMs: 3500,
};

describe("keyframeSetEasingCommand", () => {
  it("绝对毫秒折成轨内时刻：场景起点与元素起点各减一次", () => {
    const mapped = keyframeSetEasingCommand(doc, { ...selection, easing: "easeIn" });
    expect(mapped.ok).toBe(true);
    if (!mapped.ok) return;
    expect(mapped.commands).toHaveLength(1);
    expect(mapped.commands[0]).toMatchObject({
      kind: "keyframe.setEasing",
      sceneId: "s2",
      elementId: "e1",
      property: "x",
      atMs: 1000,
      easing: "easeIn",
    });
  });

  it("同一缓动不写历史", () => {
    const mapped = keyframeSetEasingCommand(doc, { ...selection, easing: "linear" });
    expect(mapped).toEqual({ ok: true, commands: [] });
  });

  it("时刻命中不到 → 失败并带属性名", () => {
    const mapped = keyframeSetEasingCommand(doc, { ...selection, atMs: 4000, easing: "easeOut" });
    expect(mapped.ok).toBe(false);
    if (mapped.ok) return;
    expect(mapped.reason).toContain("该时刻没有关键帧");
    expect(mapped.reason).toContain("x");
  });

  it("readKeyframeEasing 读回当前值，失效返回 null", () => {
    expect(readKeyframeEasing(doc, selection)).toBe("linear");
    expect(readKeyframeEasing(doc, { ...selection, atMs: 4000 })).toBeNull();
    expect(readKeyframeEasing(doc, { ...selection, sceneId: "nope" })).toBeNull();
  });
});
