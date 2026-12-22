/**
 * `ELM-01` 元素增删的判断层用例（纯函数）。
 *
 * 除了"能删/能加"，重点盯两个**不该发生**的形状：
 * 锁定的东西被删掉（用户得靠记忆与 Ctrl+Z 才知道发生了什么）、
 * 新元素比场景还长（"新建了却只显示一半"）。
 */
import { describe, expect, it } from "vitest";
import { Element, LIMITS } from "@repo/schema";
import type { TextElement } from "@repo/schema";
import {
  ELEMENT_NAME_MAX,
  NEW_TEXT_TEXT,
  planElementDuplicate,
  planElementDuplicateMany,
  planElementLock,
  planElementRemove,
  planElementRemoveMany,
  planShapeElementAdd,
  planTextElementAdd,
} from "./element-manage.ts";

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

/** 造一块合法的文字元素：复制用例全部基于它，避免每个用例手写 20 个字段 */
function textElement(overrides: Partial<TextElement> = {}): TextElement {
  const plan = planTextElementAdd({ sceneId: "s1", elementId: "t1", sceneDurationMs: 3000, elements: [] });
  if (!plan.ok) throw new Error("基准元素构造失败");
  return { ...plan.element, ...overrides };
}

describe("复制元素（ELM-03）", () => {
  it("复制 = 换个 id 再 add 一次：除 id / 名字 / 错位 / zIndex 外字段原样带走", () => {
    const src = textElement({ locked: false });
    const plan = planElementDuplicate({ elements: [src], elementId: "t1", newElementId: "t2" });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    const copy = plan.element;
    // 联合类型收窄：这条用例只对文字块断言内容字段
    if (copy.type !== "text") throw new Error("复制品的类型应与源一致");
    expect(copy.id).toBe("t2");
    expect(copy.name).toBe(`${src.name ?? "文字"} 副本`);
    expect(copy.text).toBe(src.text);
    expect(copy.style).toEqual(src.style);
    expect(plan.element.timing).toEqual(src.timing);
    // 错位 0.02，不重叠在源块正上方
    expect(plan.element.transform.x).toBeCloseTo(src.transform.x + 0.02, 5);
    expect(plan.element.transform.y).toBeCloseTo(src.transform.y + 0.02, 5);
    // 落在最上层：源块 zIndex=1 → 副本 2
    expect(plan.element.zIndex).toBe(src.zIndex + 1);
  });

  it("错位夹在画布内：贴着右下角的块复制后不越界", () => {
    const src = textElement({ transform: { x: 0.9, y: 0.9, width: 0.1, height: 0.1, rotation: 0 } });
    const plan = planElementDuplicate({ elements: [src], elementId: "t1", newElementId: "t2" });
    if (!plan.ok) return;
    expect(plan.element.transform.x).toBeLessThanOrEqual(1 - 0.1 + 1e-9);
    expect(plan.element.transform.y).toBeLessThanOrEqual(1 - 0.1 + 1e-9);
  });

  it("锁定的源拒绝：复制品若继承了锁定，用户会以为按钮坏了", () => {
    const src = textElement({ locked: true });
    const plan = planElementDuplicate({ elements: [src], elementId: "t1", newElementId: "t2" });
    expect(plan.ok).toBe(false);
    if (!plan.ok) expect(plan.reason).toContain("先解锁");
  });

  it("副本一定不带锁定（即使源字段曾经是 true 的路径）", () => {
    const src = textElement({ locked: false });
    const plan = planElementDuplicate({ elements: [src], elementId: "t1", newElementId: "t2" });
    if (!plan.ok) return;
    expect(plan.element.locked).toBe(false);
  });

  it("名字超长时截断后缀而不是砍源名（schema max 120）", () => {
    const src = textElement({ name: "名".repeat(120) });
    const plan = planElementDuplicate({ elements: [src], elementId: "t1", newElementId: "t2" });
    if (!plan.ok) return;
    expect((plan.element.name ?? "").length).toBeLessThanOrEqual(ELEMENT_NAME_MAX);
    expect(plan.element.name ?? "").toContain("副本");
  });

  it("元素数到上限拒绝", () => {
    const src = textElement();
    const many = Array.from({ length: LIMITS.elementsPerScene - 1 }, () => src);
    const plan = planElementDuplicate({ elements: [...many, src], elementId: "t1", newElementId: "t2" });
    expect(plan.ok).toBe(false);
  });

  it("找不到源元素拒绝", () => {
    expect(planElementDuplicate({ elements: [], elementId: "zz", newElementId: "t2" }).ok).toBe(false);
  });
});

describe("多选批量删除（ELM-04）", () => {
  const two = [textElement(), textElement({ id: "t2" })];

  it("普通多选一次产 N 条 element.remove，宿主能把它们当一次历史提交", () => {
    const plan = planElementRemoveMany({ sceneId: "s1", elements: two, elementIds: ["t1", "t2"] });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.commands).toHaveLength(2);
    expect(plan.commands.map((command) => command.elementId)).toEqual(["t1", "t2"]);
    expect(plan.commands.every((command) => command.kind === "element.remove")).toBe(true);
  });

  it("任何一个锁定就整批拒绝，并点名是哪几个——不跳过、不留半批", () => {
    const withLocked = [textElement(), textElement({ id: "t2", locked: true }), textElement({ id: "t3" })];
    const plan = planElementRemoveMany({ sceneId: "s1", elements: withLocked, elementIds: ["t1", "t2", "t3"] });
    expect(plan.ok).toBe(false);
    if (!plan.ok) {
      expect(plan.reason).toContain("锁定");
      expect(plan.reason).toContain("t2");
    }
  });

  it("空选中拒绝：别产一条空命令序列", () => {
    expect(planElementRemoveMany({ sceneId: "s1", elements: two, elementIds: [] }).ok).toBe(false);
  });

  it("选中项已不在场景（文档刚变过）点名缺的 id", () => {
    const plan = planElementRemoveMany({ sceneId: "s1", elements: two, elementIds: ["t1", "zz"] });
    expect(plan.ok).toBe(false);
    if (!plan.ok) expect(plan.reason).toContain("zz");
  });
});

describe("多选批量复制（ELM-04）", () => {
  const first = textElement();
  const two = [first, textElement({ id: "t2" })];

  it("每份副本按序号错位：第 1 份 +0.02、第 2 份 +0.04，不会叠成一张", () => {
    const plan = planElementDuplicateMany({
      elements: two,
      elementIds: ["t1", "t2"],
      nextId: (_source, index) => `c${String(index)}`,
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.elements.map((element) => element.id)).toEqual(["c0", "c1"]);
    expect(plan.elements[0]?.transform.x).toBeCloseTo(first.transform.x + 0.02, 5);
    expect(plan.elements[1]?.transform.x).toBeCloseTo(first.transform.x + 0.04, 5);
    // zIndex 依次往上，不与副本自身打架（基准取场景最大值）
    expect(plan.elements[0]?.zIndex).toBe(first.zIndex + 1);
    expect(plan.elements[1]?.zIndex).toBe(first.zIndex + 2);
  });

  it("有锁定就整批拒绝（复制品会立刻可拖，但用户得先知道自己锁了谁）", () => {
    const locked = [textElement({ locked: true }), textElement({ id: "t2" })];
    const plan = planElementDuplicateMany({ elements: locked, elementIds: ["t1", "t2"], nextId: () => "c" });
    expect(plan.ok).toBe(false);
    if (!plan.ok) expect(plan.reason).toContain("先解锁");
  });

  it("复制后会超出元素上限时拒绝，并说出上限值", () => {
    const many = Array.from({ length: LIMITS.elementsPerScene }, (_, index) => textElement({ id: `t${String(index)}` }));
    const plan = planElementDuplicateMany({ elements: many, elementIds: ["t0", "t1"], nextId: () => "c" });
    expect(plan.ok).toBe(false);
    if (!plan.ok) expect(plan.reason).toContain(String(LIMITS.elementsPerScene));
  });

  it("空选中拒绝", () => {
    expect(planElementDuplicateMany({ elements: two, elementIds: [], nextId: () => "c" }).ok).toBe(false);
  });
});

describe("新建形状（E-06）", () => {
  const base = { sceneId: "s1", elementId: "sh9", sceneDurationMs: 3000, elements: [] as const };

  it("矩形/椭圆是 20%×20% 的居中色块，直线是 60%×2% 的横条", () => {
    const rect = planShapeElementAdd({ ...base, kind: "rect" });
    const ellipse = planShapeElementAdd({ ...base, kind: "ellipse" });
    const line = planShapeElementAdd({ ...base, kind: "line" });
    expect(rect.ok && ellipse.ok && line.ok).toBe(true);
    if (!rect.ok || !ellipse.ok || !line.ok) return;
    expect(rect.element.transform).toEqual({ x: 0.4, y: 0.4, width: 0.2, height: 0.2, rotation: 0 });
    expect(ellipse.element.transform).toEqual(rect.element.transform);
    expect(line.element.transform).toEqual({ x: 0.2, y: 0.5, width: 0.6, height: 0.02, rotation: 0 });
  });

  it("新建出来是纯色，且渐变参数已就位但两端同色（切到渐变那一瞬不跳色）", () => {
    const plan = planShapeElementAdd({ ...base, kind: "rect" });
    if (!plan.ok) return;
    expect(plan.element.fillMode).toBe("solid");
    expect(plan.element.gradient).toEqual({ type: "linear", angle: 0, from: "#3B82F6", to: "#3B82F6" });
    expect(plan.element.fill).toBe("#3B82F6");
    // 名字与形状一一对应，图层面板里一眼认得出
    expect(plan.element.name).toBe("矩形");
    expect(plan.element.shape).toBe("rect");
  });

  it("铺满整幕、落在最上层、默认未锁定未隐藏", () => {
    const plan = planShapeElementAdd({ ...base, kind: "ellipse", elements: [{ zIndex: 7 }] });
    if (!plan.ok) return;
    expect(plan.element).toMatchObject({
      id: "sh9",
      type: "shape",
      timing: { start: 0, duration: 3000 },
      zIndex: 8,
      locked: false,
      hidden: false,
      radius: 0,
    });
  });

  it("元素数到上限拒绝，理由带数字", () => {
    const many = Array.from({ length: LIMITS.elementsPerScene }, () => ({ zIndex: 0 }));
    const plan = planShapeElementAdd({ ...base, kind: "rect", elements: many });
    expect(plan.ok).toBe(false);
    if (!plan.ok) expect(plan.reason).toContain(String(LIMITS.elementsPerScene));
  });

  it("场景时长为 0 也给 1ms（Timing.duration 有下限）", () => {
    const plan = planShapeElementAdd({ ...base, kind: "line", sceneDurationMs: 0 });
    if (!plan.ok) return;
    expect(plan.element.timing.duration).toBe(1);
  });

  it("造出来的元素能过 schema（radius 这类 default 不靠解析时补）", () => {
    const plan = planShapeElementAdd({ ...base, kind: "rect" });
    if (!plan.ok) return;
    expect(Element.safeParse(plan.element).success).toBe(true);
  });
});
