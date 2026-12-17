/**
 * `ELM-01` 元素增删的判断层用例（纯函数）。
 *
 * 除了"能删/能加"，重点盯两个**不该发生**的形状：
 * 锁定的东西被删掉（用户得靠记忆与 Ctrl+Z 才知道发生了什么）、
 * 新元素比场景还长（"新建了却只显示一半"）。
 */
import { describe, expect, it } from "vitest";
import { LIMITS } from "@repo/schema";
import { NEW_TEXT_TEXT, planElementLock, planElementRemove, planTextElementAdd } from "./element-manage.ts";

describe("删除", () => {
  it("普通元素可删", () => {
    expect(planElementRemove({ elements: [{ id: "t1", locked: false }], elementId: "t1" })).toEqual({ ok: true });
  });

  it("锁定的元素拒绝，理由指路「先解锁」", () => {
    const plan = planElementRemove({ elements: [{ id: "t1", locked: true }], elementId: "t1" });
    expect(plan.ok).toBe(false);
    if (!plan.ok) expect(plan.reason).toContain("先解锁");
  });

  it("找不到就拒绝（不要静默成功，否则历史里留了一条空步）", () => {
    expect(planElementRemove({ elements: [], elementId: "zz" }).ok).toBe(false);
  });
});

describe("新建文本", () => {
  const base = { sceneId: "s1", elementId: "t9", sceneDurationMs: 3000, elements: [] as const };

  it("默认铺满整幕、落在最上层、文字非空（schema 是 min(1)）", () => {
    const plan = planTextElementAdd({ ...base, elements: [{ zIndex: 3 }] });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.element).toMatchObject({
      id: "t9",
      type: "text",
      text: NEW_TEXT_TEXT,
      timing: { start: 0, duration: 3000 },
      zIndex: 4,
      locked: false,
    });
    expect(plan.element.transform).toEqual({ x: 0.1, y: 0.35, width: 0.6, height: 0.25, rotation: 0 });
  });

  it("zIndex 到上限就不再往上顶（写入 10001 会判非法）", () => {
    const plan = planTextElementAdd({ ...base, elements: [{ zIndex: 10000 }] });
    if (!plan.ok) return;
    expect(plan.element.zIndex).toBe(10000);
  });

  it("元素数到上限拒绝", () => {
    const many = Array.from({ length: LIMITS.elementsPerScene }, () => ({ zIndex: 0 }));
    const plan = planTextElementAdd({ ...base, elements: many });
    expect(plan.ok).toBe(false);
    if (!plan.ok) expect(plan.reason).toContain(String(LIMITS.elementsPerScene));
  });

  it("名字过长按 schema 上限截断，不会写出非法元素", () => {
    const plan = planTextElementAdd({ ...base, label: "名".repeat(200) });
    if (!plan.ok) return;
    expect((plan.element.name ?? "").length).toBe(120);
  });

  it("场景时长为 0 或负数时至少给 1ms（Timing.duration 有下限）", () => {
    const plan = planTextElementAdd({ ...base, sceneDurationMs: 0 });
    if (!plan.ok) return;
    expect(plan.element.timing.duration).toBe(1);
  });
});

describe("锁定 / 解锁（ELM-02）", () => {
  const s1 = "s1";

  it("普通元素可以锁：产一条 element.flags", () => {
    const plan = planElementLock({ elements: [{ id: "t1", locked: false }], sceneId: s1, elementId: "t1", locked: true });
    expect(plan).toEqual({
      ok: true,
      command: { kind: "element.flags", sceneId: s1, elementId: "t1", locked: true },
    });
  });

  it("锁定的元素可以解——这是它唯一能出来的路", () => {
    const plan = planElementLock({ elements: [{ id: "t1", locked: true }], sceneId: s1, elementId: "t1", locked: false });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.command.locked).toBe(false);
  });

  it("同值拒绝：不产命令，撤销栈里不留空步", () => {
    const plan = planElementLock({ elements: [{ id: "t1", locked: true }], sceneId: s1, elementId: "t1", locked: true });
    expect(plan.ok).toBe(false);
    if (!plan.ok) expect(plan.reason).toContain("已锁定");
  });

  it("找不到元素拒绝", () => {
    expect(planElementLock({ elements: [], sceneId: s1, elementId: "zz", locked: true }).ok).toBe(false);
  });
});
