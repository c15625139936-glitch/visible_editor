/**
 * E-08 成组的 schema 用例。
 *
 * 组是"场景上的一张名册"，所以校验重点不在单个字段，而在**名册与元素的一致性**：
 * 组成员必须存在、同一个元素不能进两个组、组窗口不能越出场景。
 */
import { describe, expect, it } from "vitest";
import { Scene } from "./scene";

const element = (id: string, start = 0, duration = 1000) => ({
  id,
  type: "shape" as const,
  shape: "rect" as const,
  fill: "#111111",
  transform: { x: 0.1, y: 0.1, width: 0.2, height: 0.2, rotation: 0 },
  timing: { start, duration },
});

function scene(groups: unknown) {
  return {
    id: "s1",
    name: "S1",
    duration: 3000,
    background: "#FFFFFF",
    elements: [element("a"), element("b")],
    audio: [],
    animations: [],
    groups,
  };
}

const group = (overrides: Record<string, unknown> = {}) => ({
  id: "g1",
  timing: { start: 0, duration: 1000 },
  members: [
    { elementId: "a", timing: { start: 0, duration: 1000 } },
    { elementId: "b", timing: { start: 0, duration: 1000 } },
  ],
  ...overrides,
});

describe("场景成组（E-08）", () => {
  it("不写 groups 也合法，且解析后不凭空多出键（老文档零迁移）", () => {
    const raw = scene(undefined);
    delete (raw as { groups?: unknown }).groups;
    const parsed = Scene.safeParse(raw);
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect("groups" in parsed.data).toBe(false);
  });

  it("两个成员的组合法，成员的旧时序原样保留", () => {
    const parsed = Scene.safeParse(scene([group()]));
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(parsed.data.groups?.[0]?.members.map((member) => member.elementId)).toEqual(["a", "b"]);
  });

  it("只有一个成员的组不合法（min 2）", () => {
    const parsed = Scene.safeParse(
      scene([group({ members: [{ elementId: "a", timing: { start: 0, duration: 1000 } }] })]),
    );
    expect(parsed.success).toBe(false);
  });

  it("成员指向不存在的元素：拒绝，issue 指到那条成员", () => {
    const parsed = Scene.safeParse(
      scene([
        group({
          members: [
            { elementId: "a", timing: { start: 0, duration: 1000 } },
            { elementId: "ghost", timing: { start: 0, duration: 1000 } },
          ],
        }),
      ]),
    );
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(parsed.error.issues[0]?.path.join(".")).toBe("groups.0.members.1.elementId");
    expect(parsed.error.issues[0]?.message).toContain("不存在的元素");
  });

  it("同一元素进两个组：拒绝（解散任一组都会写回错误时序）", () => {
    const parsed = Scene.safeParse(
      scene([
        group(),
        {
          id: "g2",
          timing: { start: 0, duration: 1000 },
          members: [
            { elementId: "b", timing: { start: 0, duration: 1000 } },
            { elementId: "a", timing: { start: 0, duration: 500 } },
          ],
        },
      ]),
    );
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(parsed.error.issues.some((issue) => issue.message.includes("同时属于"))).toBe(true);
  });

  it("组 id 重复：拒绝", () => {
    const parsed = Scene.safeParse(scene([group(), group()]));
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(parsed.error.issues.some((issue) => issue.message.includes("组 id 重复"))).toBe(true);
  });

  it("组窗口超出场景时长：拒绝", () => {
    const parsed = Scene.safeParse(
      scene([group({ timing: { start: 2500, duration: 1000 } })]),
    );
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(parsed.error.issues[0]?.path.join(".")).toBe("groups.0.timing");
  });

  it("成员旧时序超出场景时长不判违规（那是成组前存下的快照，解散时才写回）", () => {
    const parsed = Scene.safeParse(
      scene([
        group({
          members: [
            { elementId: "a", timing: { start: 0, duration: 1000 } },
            { elementId: "b", timing: { start: 2800, duration: 900 } },
          ],
        }),
      ]),
    );
    expect(parsed.success).toBe(true);
  });
});
