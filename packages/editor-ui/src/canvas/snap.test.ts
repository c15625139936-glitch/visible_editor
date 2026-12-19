import { describe, expect, it } from "vitest";
import { CANVAS_CENTER_REL, snapMove } from "./snap";
import type { SnapLine } from "./snap";

const THRESHOLD = 0.008;
const OTHER = { x: 0.1, y: 0.1, width: 0.2, height: 0.2 };

function xs(guides: readonly SnapLine[]): readonly number[] {
  return guides.filter((line) => line.axis === "x").map((line) => Number(line.position.toFixed(6)));
}

function ys(guides: readonly SnapLine[]): readonly number[] {
  return guides.filter((line) => line.axis === "y").map((line) => Number(line.position.toFixed(6)));
}

function find(guides: readonly SnapLine[], axis: "x" | "y", position: number): SnapLine | undefined {
  return guides.find((line) => line.axis === axis && Math.abs(line.position - position) < 1e-6);
}

describe("snapMove（CAN-09 吸附计算）", () => {
  it("阈值内把左边界吸到相邻元素左边界，并给出参考线", () => {
    const result = snapMove({ x: 0.108, y: 0.45, width: 0.1, height: 0.1 }, [OTHER], THRESHOLD);
    expect(result.dx).toBeCloseTo(-0.008, 6);
    expect(result.dy).toBe(0);
    // T48a：吸住左边之后，右边界正好压住对方的**中线**（0.2 = 0.1 + 0.2/2），两条都要报
    expect(xs(result.guides)).toEqual([0.1, 0.2]);
    expect(find(result.guides, "x", 0.1)?.kind).toBe("edge");
    expect(find(result.guides, "x", 0.2)?.kind).toBe("center");
  });

  it("超出阈值不吸附，也不给该轴的参考线", () => {
    const result = snapMove({ x: 0.12, y: 0.45, width: 0.1, height: 0.1 }, [OTHER], THRESHOLD);
    expect(result.dx).toBe(0);
    expect(xs(result.guides)).toEqual([]);
  });

  it("能吸到画布边界 0", () => {
    const result = snapMove({ x: 0.004, y: 0.7, width: 0.1, height: 0.1 }, [], THRESHOLD);
    expect(result.dx).toBeCloseTo(-0.004, 6);
    expect(xs(result.guides)).toEqual([0]);
  });

  it("x 与 y 独立命中（互不牵连）", () => {
    const result = snapMove({ x: 0.5, y: 0.104, width: 0.1, height: 0.1 }, [OTHER], THRESHOLD);
    expect(result.dx).toBe(0);
    expect(result.dy).toBeCloseTo(-0.004, 6);
    expect(ys(result.guides)).toEqual([0.1, 0.2]);
  });

  it("enabled:false（按住修饰键）时一律不动", () => {
    const result = snapMove({ x: 0.108, y: 0.104, width: 0.1, height: 0.1 }, [OTHER], THRESHOLD, {
      enabled: false,
    });
    expect(result).toEqual({ dx: 0, dy: 0, guides: [] });
  });

  it("阈值非正时不吸附", () => {
    const result = snapMove({ x: 0.101, y: 0.101, width: 0.1, height: 0.1 }, [OTHER], 0);
    expect(result.dx).toBe(0);
    expect(result.dy).toBe(0);
    expect(result.guides).toEqual([]);
  });
});

describe("snapMove · T48a 画布中线与多条参考线", () => {
  it("能吸到画布中线（0.5），并标成 center", () => {
    const result = snapMove({ x: 0.496, y: 0.7, width: 0.1, height: 0.1 }, [], THRESHOLD);
    expect(result.dx).toBeCloseTo(0.004, 6);
    const line = find(result.guides, "x", CANVAS_CENTER_REL);
    expect(line).toBeDefined();
    expect(line?.kind).toBe("center");
  });

  it("元素中心线对齐也算 center 类型", () => {
    const block = { x: 0.2, y: 0.2, width: 0.2, height: 0.2 }; // 中线 0.3
    const result = snapMove({ x: 0.253, y: 0.6, width: 0.1, height: 0.1 }, [block], THRESHOLD);
    expect(result.dx).toBeCloseTo(-0.003, 6);
    expect(find(result.guides, "x", 0.3)?.kind).toBe("center");
  });

  it("一次吸附把三条同时对齐的线全部报出来（不是只报最优那条）", () => {
    const block = { x: 0.1, y: 0.1, width: 0.3, height: 0.3 }; // 三边 0.1 / 0.25 / 0.4
    const result = snapMove({ x: 0.0995, y: 0.6, width: 0.3, height: 0.1 }, [block], THRESHOLD);
    expect(result.dx).toBeCloseTo(0.0005, 6);
    expect(xs(result.guides)).toEqual([0.1, 0.25, 0.4]);
    expect(find(result.guides, "x", 0.25)?.kind).toBe("center");
    expect(find(result.guides, "x", 0.1)?.kind).toBe("edge");
    expect(find(result.guides, "x", 0.4)?.kind).toBe("edge");
  });

  it("同一位置既是画布中线又是元素中心线时只出一条，且取 center", () => {
    const centered = { x: 0.45, y: 0.1, width: 0.1, height: 0.1 }; // 中线 0.5 = 画布中线
    const result = snapMove({ x: 0.497, y: 0.7, width: 0.1, height: 0.1 }, [centered], THRESHOLD);
    // 该位置既是画布中线又是对方中心线 → 只出一条，且取 center（对方两条边另有线，不算重复）
    expect(xs(result.guides).filter((position) => position === CANVAS_CENTER_REL)).toHaveLength(1);
    expect(find(result.guides, "x", CANVAS_CENTER_REL)?.kind).toBe("center");
  });

  it("没吸附也如实报出「本来就对齐」的线", () => {
    // x 差 0.02 吸不上；y 的中线正好压在画布中线上
    const result = snapMove({ x: 0.62, y: 0.45, width: 0.1, height: 0.1 }, [], THRESHOLD);
    expect(result.dx).toBe(0);
    expect(xs(result.guides)).toEqual([]);
    expect(ys(result.guides)).toEqual([CANVAS_CENTER_REL]);
  });
});
