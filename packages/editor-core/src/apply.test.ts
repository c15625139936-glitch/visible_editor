import { describe, expect, it } from "vitest";
import { safeParseDoc } from "@repo/schema";
import type { Doc, TextElement } from "@repo/schema";
import { applyCommand, IMPLEMENTED_KINDS, invertCommand } from "./apply";
import type { DocCommand } from "./commands";

function makeDoc(): Doc {
  const raw = {
    version: 1,
    id: "doc-t26",
    title: "T26-a fixture",
    canvas: { width: 1920, height: 1080, background: "#FFFFFF" },
    scenes: [
      {
        id: "s1",
        name: "S1",
        duration: 5000,
        elements: [
          {
            id: "t1",
            type: "text",
            text: "hi",
            transform: { x: 0.1, y: 0.1, width: 0.3, height: 0.2 },
            timing: { start: 0, duration: 3000 },
            style: { fontSize: 32 },
          },
        ],
        audio: [],
        animations: [
          {
            targetId: "t1",
            property: "x",
            keyframes: [
              { t: 0, value: 0.1 },
              { t: 1000, value: 0.5 },
              { t: 2000, value: 0.3 },
            ],
          },
        ],
      },
    ],
  };
  const result = safeParseDoc(raw);
  if (!result.success) throw new Error("fixture 不合法：" + JSON.stringify(result.error.issues));
  return result.data;
}

function scene0(doc: Doc) {
  const scene = doc.scenes[0];
  if (scene === undefined) throw new Error("fixture 无场景");
  return scene;
}

function element0(doc: Doc): TextElement {
  const element = scene0(doc).elements[0];
  if (element === undefined || element.type !== "text") throw new Error("fixture 无 text 元素");
  return element;
}

function patch(path: string, value: unknown): DocCommand {
  return { kind: "element.patch", sceneId: "s1", elementId: "t1", path, value };
}

describe("applyCommand · element.patch（T26-a）", () => {
  it("改 timing.start：只换被触到的分支，原 doc 不变", () => {
    const doc = makeDoc();
    const before = element0(doc);
    const result = applyCommand(doc, patch("timing.start", 500));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const after = element0(result.doc);
    expect(after.timing.start).toBe(500);
    expect(after.transform).toBe(before.transform);
    expect(after.style).toBe(before.style);
    expect(scene0(result.doc).animations).toBe(scene0(doc).animations);
    expect(before.timing.start).toBe(0);
  });

  it("timing 超出场景时长 → VALIDATION（schema 兜底）", () => {
    const result = applyCommand(makeDoc(), patch("timing.duration", 6000));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe("VALIDATION");
  });

  it("start 顶到场景末尾 → VALIDATION", () => {
    const result = applyCommand(makeDoc(), patch("timing.start", 5000));
    expect(result.ok).toBe(false);
  });

  it("禁写根段 props → VALIDATION", () => {
    const result = applyCommand(makeDoc(), patch("props", { x: 1 }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe("VALIDATION");
  });

  it("三层路径 → VALIDATION，不静默忽略", () => {
    const result = applyCommand(makeDoc(), patch("style.color.deep", "#000000"));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.message).toContain("最多两层");
  });

  it("元素不存在 → NOT_FOUND", () => {
    const result = applyCommand(makeDoc(), patch("timing.start", 100));
    expect(result.ok).toBe(true);
    const missing = applyCommand(makeDoc(), {
      kind: "element.patch",
      sceneId: "s1",
      elementId: "nope",
      path: "timing.start",
      value: 100,
    });
    expect(missing.ok).toBe(false);
    if (missing.ok) return;
    expect(missing.error.kind).toBe("NOT_FOUND");
  });
});

describe("applyCommand · keyframe.move（T26-a）", () => {
  it("平移关键帧成功，其余帧引用不变语义保持", () => {
    const doc = makeDoc();
    const result = applyCommand(doc, {
      kind: "keyframe.move",
      sceneId: "s1",
      elementId: "t1",
      property: "x",
      fromMs: 1000,
      toMs: 1500,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const track = scene0(result.doc).animations[0];
    if (track === undefined) return;
    expect(track.keyframes.map((frame) => frame.t)).toEqual([0, 1500, 2000]);
    expect(track.keyframes[1]?.value).toBe(0.5);
  });

  it("目标时间已有关键帧 → VALIDATION，不合并不覆盖", () => {
    const result = applyCommand(makeDoc(), {
      kind: "keyframe.move",
      sceneId: "s1",
      elementId: "t1",
      property: "x",
      fromMs: 1000,
      toMs: 2000,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe("VALIDATION");
  });

  it("平移后破坏严格递增 → VALIDATION", () => {
    const result = applyCommand(makeDoc(), {
      kind: "keyframe.move",
      sceneId: "s1",
      elementId: "t1",
      property: "x",
      fromMs: 2000,
      toMs: 500,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.message).toContain("递增");
  });
});

describe("未实现命令与撤销一致", () => {
  it("范围外的 kind 返回 VALIDATION 而不是抛", () => {
    const result = applyCommand(makeDoc(), { kind: "canvas.set", width: 800, height: 600 });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe("VALIDATION");
    expect(IMPLEMENTED_KINDS).toHaveLength(2);
  });

  it("element.patch 逆后再 apply，文档回到原状", () => {
    const doc = makeDoc();
    const command = patch("timing.duration", 2000);
    const applied = applyCommand(doc, command);
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    const inverse = invertCommand(doc, command);
    expect(inverse).not.toBeNull();
    if (inverse === null) return;
    const single = Array.isArray(inverse) ? inverse[0] : (inverse as DocCommand);
    if (single === undefined) return;
    const reverted = applyCommand(applied.doc, single);
    expect(reverted.ok).toBe(true);
    if (!reverted.ok) return;
    expect(reverted.doc).toEqual(doc);
  });

  it("keyframe.move 逆后再 apply，文档回到原状", () => {
    const doc = makeDoc();
    const command: DocCommand = {
      kind: "keyframe.move",
      sceneId: "s1",
      elementId: "t1",
      property: "x",
      fromMs: 1000,
      toMs: 1500,
    };
    const applied = applyCommand(doc, command);
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    const inverse = invertCommand(doc, command);
    expect(inverse).not.toBeNull();
    if (inverse === null) return;
    const single = Array.isArray(inverse) ? inverse[0] : (inverse as DocCommand);
    if (single === undefined) return;
    const reverted = applyCommand(applied.doc, single);
    expect(reverted.ok).toBe(true);
    if (!reverted.ok) return;
    expect(reverted.doc).toEqual(doc);
  });
});
