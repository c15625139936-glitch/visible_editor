import { describe, expect, it } from "vitest";
import { SCHEMA_VERSION } from "@repo/schema";
import type { Doc, Scene } from "@repo/schema";
import { applyCommand, invertCommand } from "./apply";
import { COMMAND_KINDS } from "./commands";
import type { EasingName, KeyframeSetEasingCommand } from "./commands";

const scene: Scene = {
  id: "s1",
  name: "场景一",
  duration: 3000,
  background: "#FFFFFF",
  elements: [
    {
      id: "e1",
      type: "text",
      name: "标题",
      text: "内容",
      transform: { x: 0.1, y: 0.1, width: 0.6, height: 0.2, rotation: 0 },
      opacity: 1,
      zIndex: 1,
      locked: false,
      timing: { start: 0, duration: 3000 },
      style: {
        fontSize: 32,
        fontFamily: "system-ui",
        fontWeight: 400,
        color: "#111111",
        align: "left",
        lineHeight: 1.4,
        letterSpacing: 0,
      },
    },
  ],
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
  id: "doc-t11b",
  title: "T11-b 夹具",
  canvas: { width: 1280, height: 720, background: "#FFFFFF", fps: 30 },
  scenes: [scene],
};

function cmd(easing: EasingName): KeyframeSetEasingCommand {
  return {
    kind: "keyframe.setEasing",
    sceneId: "s1",
    elementId: "e1",
    property: "x",
    atMs: 1000,
    easing,
  };
}

describe("keyframe.setEasing（第 21 条，TML-10 后命令表 27 条、E-03 后 28 条、E-08 后 29 条、T-06 后 30 条、A-03 后 31 条）", () => {
  it("命令表 31 条且纳入实现清单", () => {
    expect(COMMAND_KINDS).toHaveLength(31);
    expect(COMMAND_KINDS).toContain("keyframe.setEasing");
  });

  it("改缓动只动 easing，t 与 value 原样", () => {
    const result = applyCommand(doc, cmd("easeOut"));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const frames = result.doc.scenes[0]?.animations[0]?.keyframes;
    expect(frames?.[1]?.easing).toBe("easeOut");
    expect(frames?.[1]?.t).toBe(1000);
    expect(frames?.[1]?.value).toBe(0.5);
    expect(frames?.[0]?.easing).toBe("linear");
  });

  it("同一缓动幂等：成功且文档引用不变", () => {
    const result = applyCommand(doc, cmd("linear"));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.doc).toBe(doc);
  });

  it("帧不存在 → NOT_FOUND，不抛错", () => {
    const result = applyCommand(doc, { ...cmd("spring"), atMs: 999 });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe("NOT_FOUND");
    expect(result.error.message).toContain("关键帧不存在");
  });

  it("逆命令回原缓动", () => {
    const inverse = invertCommand(doc, cmd("spring"));
    expect(inverse).toEqual({
      kind: "keyframe.setEasing",
      sceneId: "s1",
      elementId: "e1",
      property: "x",
      atMs: 1000,
      easing: "linear",
    });
  });
});
