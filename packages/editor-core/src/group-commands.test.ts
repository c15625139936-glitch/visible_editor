/**
 * `group.set`（E-08）的命令层用例。
 *
 * 组名册是**整数组写**：一次成组 / 一次解散 / 一次改组窗口，各只落一步历史。
 * 这里只钉命令层的三件事：能写进去、非法名册被挡住、与现值相同不产生空步。
 */
import { describe, expect, it } from "vitest";
import type { Doc, SceneGroup } from "@repo/schema";
import { applyCommand, IMPLEMENTED_KINDS, invertCommand } from "./apply";
import { COMMAND_KINDS } from "./commands";
import type { DocCommand, GroupSetCommand } from "./commands";

const shape = (id: string, start: number, duration: number) => ({
  id,
  type: "shape" as const,
  shape: "rect" as const,
  fill: "#111111",
  transform: { x: 0.1, y: 0.1, width: 0.2, height: 0.2, rotation: 0 },
  timing: { start, duration },
});

function makeDoc(): Doc {
  return {
    version: 1,
    id: "doc-e08",
    title: "E-08 fixture",
    canvas: { width: 1920, height: 1080, background: "#FFFFFF" },
    scenes: [
      {
        id: "s1",
        name: "S1",
        duration: 5000,
        background: "#FFFFFF",
        elements: [shape("a", 0, 1000), shape("b", 2000, 800), shape("c", 0, 500)],
        audio: [],
        animations: [],
      },
    ],
  } as unknown as Doc;
}

const group = (overrides: Partial<SceneGroup> = {}): SceneGroup =>
  ({
    id: "g1",
    timing: { start: 0, duration: 2800 },
    members: [
      { elementId: "a", timing: { start: 0, duration: 1000 } },
      { elementId: "b", timing: { start: 2000, duration: 800 } },
    ],
    ...overrides,
  }) as SceneGroup;

const setCmd = (groups: readonly SceneGroup[]): GroupSetCommand => ({
  kind: "group.set",
  sceneId: "s1",
  groups,
});

describe("group.set（E-08）", () => {
  it("kind 已登记在 COMMAND_KINDS 与 IMPLEMENTED_KINDS 两侧", () => {
    expect(COMMAND_KINDS).toContain("group.set");
    expect(IMPLEMENTED_KINDS).toContain("group.set");
  });

  it("写入名册：场景多出 groups，成员的旧时序原样保存", () => {
    const result = applyCommand(makeDoc(), setCmd([group()]));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const scene = result.doc.scenes[0];
    expect(scene?.groups?.length).toBe(1);
    expect(scene?.groups?.[0]?.members.map((member) => member.elementId)).toEqual(["a", "b"]);
    expect(scene?.groups?.[0]?.members[0]?.timing).toEqual({ start: 0, duration: 1000 });
  });

  it("传空数组 = 这一幕没有组，且不留下空的 groups 键", () => {
    const withGroup = applyCommand(makeDoc(), setCmd([group()]));
    expect(withGroup.ok).toBe(true);
    if (!withGroup.ok) return;
    const cleared = applyCommand(withGroup.doc, setCmd([]));
    expect(cleared.ok).toBe(true);
    if (!cleared.ok) return;
    expect("groups" in (cleared.doc.scenes[0] ?? {})).toBe(false);
  });

  it("成员元素不存在：NOT_FOUND，错误里带元素 id", () => {
    const result = applyCommand(
      makeDoc(),
      setCmd([
        group({
          members: [
            { elementId: "a", timing: { start: 0, duration: 1000 } },
            { elementId: "ghost", timing: { start: 0, duration: 1000 } },
          ],
        }),
      ]),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe("NOT_FOUND");
    expect(result.error.message).toContain("ghost");
  });

  it("同一元素进两个组：VALIDATION", () => {
    const result = applyCommand(
      makeDoc(),
      setCmd([
        group(),
        group({
          id: "g2",
          members: [
            { elementId: "b", timing: { start: 0, duration: 1000 } },
            { elementId: "c", timing: { start: 0, duration: 500 } },
          ],
        }),
      ]),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe("VALIDATION");
    expect(result.error.message).toContain("同时属于");
  });

  it("与现值相同的名册：返回同一个 doc 对象（不压空历史）", () => {
    const first = applyCommand(makeDoc(), setCmd([group()]));
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const again = applyCommand(first.doc, setCmd([group()]));
    expect(again.ok).toBe(true);
    if (!again.ok) return;
    expect(again.doc).toBe(first.doc);
  });

  it("逆命令能还原成组前的名册", () => {
    const before = makeDoc();
    const command = setCmd([group()]);
    const inverse = invertCommand(before, command);
    expect(inverse).not.toBeNull();
    expect(Array.isArray(inverse)).toBe(false);
    if (inverse === null || Array.isArray(inverse)) return;
    // `InvertCommand` 的返回值可能是命令序列；`group.set` 是单条，这里先收窄再断言
    const single = inverse as DocCommand;
    expect(single.kind).toBe("group.set");
    if (single.kind !== "group.set") return;
    expect(single.groups).toEqual([]);
  });
});
