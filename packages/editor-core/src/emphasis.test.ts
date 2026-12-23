/**
 * `element.emphasis` 命令（`A-03`）。
 *
 * 三条判据：能设、能清（键真的被删掉而不是写 null）、值没变不落新历史。
 * 逆命令单独验，因为撤销一致性是这套命令表的既有契约（每条命令都要能反推）。
 */
import { describe, expect, it } from "vitest";
import type { Doc } from "@repo/schema";
import type { DocCommand } from "./commands";
import { applyCommand, invertCommand } from "./apply";

function makeDoc(): Doc {
  return {
    version: 1,
    id: "doc-emphasis",
    title: "强调",
    canvas: { width: 1920, height: 1080, background: "#FFFFFF", fps: 30 },
    scenes: [
      {
        id: "s1",
        name: "S1",
        duration: 4000,
        background: "#FFFFFF",
        elements: [
          {
            id: "e1",
            type: "image",
            src: "https://example.com/a.png",
            fit: "cover",
            transform: { x: 0.2, y: 0.2, width: 0.4, height: 0.3, rotation: 0 },
            opacity: 1,
            zIndex: 0,
            locked: false,
            timing: { start: 0, duration: 3000 },
          },
        ],
        audio: [],
        animations: [],
      },
    ],
  } as Doc;
}

const set = (preset: "pulse" | "shake" | "blink" | "float" | null): DocCommand => ({
  kind: "element.emphasis",
  sceneId: "s1",
  elementId: "e1",
  preset,
});

describe("element.emphasis", () => {
  it("设脉冲：元素上出现 emphasis 字段", () => {
    const result = applyCommand(makeDoc(), set("pulse"));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.doc.scenes[0]?.elements[0]?.emphasis).toBe("pulse");
  });

  it("清除：键被删掉，而不是写成 null 或 undefined", () => {
    const withPulse = applyCommand(makeDoc(), set("pulse"));
    expect(withPulse.ok).toBe(true);
    if (!withPulse.ok) return;

    const cleared = applyCommand(withPulse.doc, set(null));
    expect(cleared.ok).toBe(true);
    if (!cleared.ok) return;
    expect("emphasis" in (cleared.doc.scenes[0]?.elements[0] ?? {})).toBe(false);
  });

  it("重复点同一个：文档引用不变（不白压一格历史）", () => {
    const withPulse = applyCommand(makeDoc(), set("pulse"));
    expect(withPulse.ok).toBe(true);
    if (!withPulse.ok) return;

    const again = applyCommand(withPulse.doc, set("pulse"));
    expect(again.ok).toBe(true);
    if (again.ok) expect(again.doc).toBe(withPulse.doc);
  });

  it("换预设：整体替换，不叠加（元素上只有一个强调）", () => {
    const pulse = applyCommand(makeDoc(), set("pulse"));
    expect(pulse.ok).toBe(true);
    if (!pulse.ok) return;
    const shake = applyCommand(pulse.doc, set("shake"));
    expect(shake.ok).toBe(true);
    if (shake.ok) expect(shake.doc.scenes[0]?.elements[0]?.emphasis).toBe("shake");
  });

  it("元素不存在 -> NOT_FOUND，不抛", () => {
    const result = applyCommand(makeDoc(), {
      kind: "element.emphasis",
      sceneId: "s1",
      elementId: "nope",
      preset: "pulse",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.kind).toBe("NOT_FOUND");
  });

  it("逆命令：原本没有强调 -> 逆为 null（清除）", () => {
    const inverse = invertCommand(makeDoc(), set("pulse"));
    expect(inverse).toEqual({ kind: "element.emphasis", sceneId: "s1", elementId: "e1", preset: null });
  });

  it("逆命令：原本是脉冲 -> 逆回脉冲，撤销后原样恢复", () => {
    const pulse = applyCommand(makeDoc(), set("pulse"));
    if (!pulse.ok) throw new Error("前置失败");
    const inverse = invertCommand(pulse.doc, set("shake"));
    expect(inverse).toEqual({ kind: "element.emphasis", sceneId: "s1", elementId: "e1", preset: "pulse" });
  });
});
