/** T16-f 对齐 / 分布计划：全在纯函数里判，不起浏览器。 */
import { describe, expect, it } from "vitest";
import { filterUnchanged, planAlign, type AlignTarget } from "./align-actions.ts";

const CANVAS = { width: 1280, height: 720 };
const TARGETS: readonly AlignTarget[] = [
  { id: "a", transform: { x: 0.1, y: 0.1, width: 0.2, height: 0.1 } },
  { id: "b", transform: { x: 0.5, y: 0.35, width: 0.1, height: 0.05 } },
  { id: "c", transform: { x: 0.8, y: 0.6, width: 0.1, height: 0.1 } },
];

function pick(plans: ReturnType<typeof planAlign>, id: string) {
  const hit = plans.find((p) => p.id === id);
  if (hit === undefined) throw new Error("missing " + id);
  return hit;
}

describe("T16-f 对齐 / 分布计划", () => {
  it("left：三元素左边贴到组最小 x，y 不动", () => {
    const plans = planAlign(TARGETS, "left", CANVAS);
    for (const p of plans) expect(p.x).toBeCloseTo(0.1, 6);
    expect(pick(plans, "b").y).toBeCloseTo(0.35, 6);
  });

  it("right：右边缘对齐（在 px 空间验证）", () => {
    const plans = planAlign(TARGETS, "right", CANVAS);
    const expected = (0.8 + 0.1) * CANVAS.width;
    for (const p of plans) expect((p.x + p.width) * CANVAS.width).toBeCloseTo(expected, 6);
  });

  it("top：只改 y，x 保持", () => {
    const plans = planAlign(TARGETS, "top", CANVAS);
    for (const p of plans) expect(p.y).toBeCloseTo(0.1, 6);
    expect(pick(plans, "c").x).toBeCloseTo(0.8, 6);
  });

  it("vcenter：纵向中心对齐，W/H 基准不同也不漂", () => {
    const plans = planAlign(TARGETS, "vcenter", CANVAS);
    const centerY = (p: { y: number; height: number }) => p.y * CANVAS.height + (p.height * CANVAS.width) / 2;
    const first = centerY(pick(plans, "a"));
    for (const p of plans) expect(centerY(p)).toBeCloseTo(first, 6);
  });

  it("distribute-x：首尾不动、中间等间隙", () => {
    const plans = planAlign(TARGETS, "distribute-x", CANVAS);
    const a = pick(plans, "a");
    const b = pick(plans, "b");
    const c = pick(plans, "c");
    expect(a.x).toBeCloseTo(0.1, 6);
    expect(c.x).toBeCloseTo(0.8, 6);
    const gapAB = (b.x - a.x) * CANVAS.width - 0.2 * CANVAS.width;
    const gapBC = (c.x - b.x) * CANVAS.width - 0.1 * CANVAS.width;
    expect(gapAB).toBeCloseTo(gapBC, 6);
  });

  it("分布不足 3 个时原样返回", () => {
    const two = planAlign(TARGETS.slice(0, 2), "distribute-x", CANVAS);
    expect(two).toHaveLength(2);
    expect(two[0]!.x).toBeCloseTo(0.1, 6);
    expect(two[1]!.x).toBeCloseTo(0.5, 6);
  });
});

describe("T26-c2 空计划过滤（filterUnchanged）", () => {
  it("计划与现值一致 → 全剔掉（重复点同一个钮是零命令）", () => {
    const aligned: readonly AlignTarget[] = [
      { id: "a", transform: { x: 0.1, y: 0.1, width: 0.2, height: 0.1 } },
      { id: "b", transform: { x: 0.1, y: 0.35, width: 0.2, height: 0.1 } },
      { id: "c", transform: { x: 0.1, y: 0.6, width: 0.2, height: 0.1 } },
    ];
    const plans = planAlign(aligned, "left", CANVAS);
    expect(filterUnchanged(plans, aligned)).toHaveLength(0);
  });

  it("只有两个元素真的动 → 只留它们两条", () => {
    const plans = planAlign(TARGETS, "left", CANVAS);
    expect(filterUnchanged(plans, TARGETS).map((p) => p.id)).toEqual(["b", "c"]);
  });

  it("浮点尾数在容差内算没动（分布累加会留 1e-17）", () => {
    const targets: readonly AlignTarget[] = [
      { id: "a", transform: { x: 0.06, y: 0.2, width: 0.2, height: 0.1 } },
      { id: "b", transform: { x: 0.3, y: 0.2, width: 0.2, height: 0.1 } },
      { id: "c", transform: { x: 0.45, y: 0.2, width: 0.2, height: 0.1 } },
      { id: "d", transform: { x: 0.8, y: 0.2, width: 0.2, height: 0.1 } },
    ];
    const plans = planAlign(targets, "distribute-x", CANVAS);
    const almost = targets.map((target) => ({
      id: target.id,
      transform: {
        ...target.transform,
        x: (plans.find((p) => p.id === target.id)?.x ?? target.transform.x) + 1e-9,
      },
    }));
    expect(filterUnchanged(plans, almost)).toHaveLength(0);
  });

  it("反例：差 1e-3 就是真位移，不能被容差吃掉", () => {
    const targets: readonly AlignTarget[] = [
      { id: "a", transform: { x: 0.1, y: 0.1, width: 0.2, height: 0.1 } },
    ];
    const plans = planAlign(targets, "left", CANVAS).map((p) => ({ ...p, x: p.x + 1e-3 }));
    expect(filterUnchanged(plans, targets)).toHaveLength(1);
  });
});
