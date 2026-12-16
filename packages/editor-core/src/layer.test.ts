/**
 * `planLayer` 的边界（T15-a1）。
 *
 * 五个组必须穷举完，因为这几条边界在浏览器里很难造：
 * ① 单元素四方向；② 多选连续（上下移一格必须整块挪）；③ 多选分散；
 * ④ 全选 no-op（四条全返回空）；⑤ 已在顶/已在底（单方向 no-op）。
 *
 * 断言方式统一：把 steps 逐条应用回初始序列，**必须得到期望排列**。
 * 只断 steps 的字面值会把「步骤对但应用顺序错」放过去——而应用顺序正是这个函数最容易错的地方。
 */
import { describe, expect, it } from "vitest";

import { LAYER_OPS, planLayer, type LayerOp, type LayerStep } from "./layer.ts";

/** 按步骤逐条应用（与 `element.reorder` 的语义一致：每步的 to 是「此刻」的下标） */
function applySteps(ids: readonly string[], steps: readonly LayerStep[]): readonly string[] {
  const work = [...ids];
  for (const step of steps) {
    const at = work.indexOf(step.id);
    expect(at, `${step.id} 必须在序列里`).toBeGreaterThanOrEqual(0);
    work.splice(at, 1);
    work.splice(step.to, 0, step.id);
  }
  return work;
}

const IDS = ["a", "b", "c"] as const;

describe("planLayer 单元素四方向", () => {
  const cases: readonly { op: LayerOp; expected: readonly string[] }[] = [
    { op: "top", expected: ["a", "c", "b"] },
    { op: "bottom", expected: ["b", "a", "c"] },
    { op: "up", expected: ["b", "a", "c"] },
    { op: "down", expected: ["a", "c", "b"] },
  ];

  for (const item of cases) {
    it(`${item.op}：b 一位，steps 应用后得到 ${item.expected.join(",")}`, () => {
      const steps = planLayer(IDS, ["b"], item.op);
      expect(steps.length).toBe(1);
      expect(applySteps(IDS, steps)).toEqual(item.expected);
    });
  }
});

describe("planLayer 多选连续（整块挪）", () => {
  const LONG = ["a", "b", "c", "d", "e"] as const;

  it("up：[b,c] 整块上移一格，b 与 c 相对顺序不变", () => {
    const steps = planLayer(LONG, ["b", "c"], "up");
    expect(applySteps(LONG, steps)).toEqual(["b", "c", "a", "d", "e"]);
  });

  it("down：[c,d] 整块下移一格", () => {
    const steps = planLayer(LONG, ["c", "d"], "down");
    expect(applySteps(LONG, steps)).toEqual(["a", "b", "e", "c", "d"]);
  });

  it("top：[b,c] 置顶后仍是 b 在 c 前", () => {
    const steps = planLayer(LONG, ["b", "c"], "top");
    expect(applySteps(LONG, steps)).toEqual(["a", "d", "e", "b", "c"]);
  });
});

describe("planLayer 多选分散（夹着未被选中的元素）", () => {
  const LONG = ["a", "b", "c", "d"] as const;

  it("up：[a,c] 上移后 c 越过 b，a 已在顶不动", () => {
    const steps = planLayer(LONG, ["a", "c"], "up");
    expect(applySteps(LONG, steps)).toEqual(["a", "c", "b", "d"]);
  });

  it("bottom：[b,d] 置底后 b 在 d 前", () => {
    const steps = planLayer(LONG, ["b", "d"], "bottom");
    expect(applySteps(LONG, steps)).toEqual(["b", "d", "a", "c"]);
  });
});

describe("planLayer 全选 no-op", () => {
  for (const op of LAYER_OPS) {
    it(`${op}：全选时返回空（按钮该置灰）`, () => {
      expect(planLayer(IDS, [...IDS], op)).toEqual([]);
    });
  }
});

describe("planLayer 只挪选中的元素", () => {
  it("置顶单元素：步骤里的 id 就是它，不是被它挤下去的那个", () => {
    expect(planLayer(IDS, ["b"], "top")).toEqual([{ id: "b", to: 2 }]);
  });

  it("多选置顶：两条步骤都属于选中集，且按「高到低」处理", () => {
    const steps = planLayer(["a", "b", "c", "d", "e"], ["b", "c"], "top");
    expect(steps.map((step) => step.id)).toEqual(["c", "b"]);
    for (const step of steps) expect(["b", "c"]).toContain(step.id);
  });

  it("多选置底：两条步骤都属于选中集，且按「低到高」处理", () => {
    const steps = planLayer(["a", "b", "c"], ["b", "c"], "bottom");
    expect(steps.map((step) => step.id)).toEqual(["b", "c"]);
  });
});

describe("planLayer 已在顶 / 已在底", () => {
  it("up：首个元素已在顶 → 空", () => {
    expect(planLayer(IDS, ["a"], "up")).toEqual([]);
  });

  it("down：末个元素已在底 → 空", () => {
    expect(planLayer(IDS, ["c"], "down")).toEqual([]);
  });

  it("top：末位元素已在栈顶 → 空", () => {
    // 「顶」= 数组末位（zIndex 最大）。c 已在末位，置顶不该产步。
    expect(planLayer(IDS, ["c"], "top")).toEqual([]);
  });

  it("bottom：首位元素已在栈底 → 空", () => {
    expect(planLayer(IDS, ["a"], "bottom")).toEqual([]);
  });

  it("id 不在场景里（脏选中）→ 空，不抛", () => {
    expect(planLayer(IDS, ["ghost"], "top")).toEqual([]);
  });
});
