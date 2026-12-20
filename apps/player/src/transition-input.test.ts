/**
 * 播放页的转场输入装配（A-05）。
 *
 * 这一层是"engine 的窗口"与"renderer 的输入"之间的唯一换算点，所以断言要看三件
 * 事：kind/progress 原样透传、上一幕快照取的是**它自己的终帧**（不是首帧）、
 * 不在窗口内时给 null（播放页据此退回单层渲染，不多画一棵树）。
 */
import { describe, expect, it } from "vitest";
import { SCHEMA_VERSION } from "@repo/schema";
import type { Doc, Scene } from "@repo/schema";
import { buildTransitionInput } from "./transition-input";

function text(id: string, text: string, duration: number): Scene["elements"][number] {
  return {
    id,
    type: "text",
    text,
    transform: { x: 0.1, y: 0.1, width: 0.3, height: 0.2, rotation: 0 },
    timing: { start: 0, duration },
    opacity: 1,
    zIndex: 0,
    locked: false,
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

const doc: Doc = {
  version: SCHEMA_VERSION,
  id: "doc-transition-input",
  title: "转场输入",
  canvas: { width: 1920, height: 1080, background: "#FFFFFF", fps: 30 },
  scenes: [
    {
      id: "s1",
      name: "S1",
      duration: 1000,
      background: "#FFFFFF",
      elements: [text("a", "上一幕", 1000)],
      audio: [],
      animations: [],
    },
    {
      id: "s2",
      name: "S2",
      duration: 2000,
      background: "#FFFFFF",
      elements: [text("b", "这一幕", 2000)],
      audio: [],
      animations: [],
      transition: { kind: "push-left", durationMs: 500 },
    },
  ],
};

describe("buildTransitionInput", () => {
  it("窗口内：kind / progress 透传，上一幕是 s1 且快照定格在 1000ms", () => {
    const input = buildTransitionInput(doc, 1, 250);
    expect(input).not.toBeNull();
    if (input === null) return;
    expect(input.kind).toBe("push-left");
    expect(input.progress).toBe(0.5);
    expect(input.fromScene.id).toBe("s1");
    // duration−1：传 1000 会让上一幕整帧不可见（resolveScene 左闭右开）
    expect(input.fromSnapshot.localT).toBe(999);
    // 上一幕的元素在它自己的终帧上仍然可见（timing 覆盖 [0,1000]）
    expect(input.fromSnapshot.elements[0]?.visible).toBe(true);
  });

  it("窗口外 / 第一幕：null（播放页据此只画一层）", () => {
    expect(buildTransitionInput(doc, 1, 500)).toBeNull();
    expect(buildTransitionInput(doc, 0, 100)).toBeNull();
  });

  it("进度随局部时间线性：0 / 0.25 / 0.999", () => {
    expect(buildTransitionInput(doc, 1, 0)?.progress).toBe(0);
    expect(buildTransitionInput(doc, 1, 125)?.progress).toBe(0.25);
    expect(buildTransitionInput(doc, 1, 499)?.progress).toBeCloseTo(0.998, 10);
  });
});
