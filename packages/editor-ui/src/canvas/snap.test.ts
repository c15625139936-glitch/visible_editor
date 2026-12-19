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
    expect(result).toEqual({ dx: 0, dy: 0, guides: [], spacings: [] });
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

describe("snapMove · T48b 等距参考线", () => {
  /** 同一行：A 的右边在 0.2，B 的左边在 0.9 */
  const A = { x: 0.1, y: 0.1, width: 0.1, height: 0.1 };
  const B = { x: 0.9, y: 0.1, width: 0.1, height: 0.1 };

  it("两侧缺口接近相等时，把元素摆到正中并给出两段缺口", () => {
    // 左 0.247 / 右 0.253，目标位置 0.45（A 右边 0.2、B 左边 0.9、宽 0.2）
    const result = snapMove({ x: 0.447, y: 0.1, width: 0.2, height: 0.1 }, [A, B], THRESHOLD);
    expect(result.dx).toBeCloseTo(0.003, 6);
    expect(result.spacings).toHaveLength(2);
    const [left, right] = result.spacings;
    expect(left?.gap).toBeCloseTo(0.25, 6);
    expect(right?.gap).toBeCloseTo(0.25, 6);
    expect(left?.from).toBeCloseTo(0.2, 6);
    expect(left?.to).toBeCloseTo(0.45, 6);
    expect(right?.from).toBeCloseTo(0.65, 6);
    expect(right?.to).toBeCloseTo(0.9, 6);
    // 缺口画在元素中线高度上
    expect(left?.at).toBeCloseTo(0.15, 6);
    expect(left?.axis).toBe("x");
  });

  it("不在同一行（纵向不重叠）就不算间距", () => {
    const far = { x: 0.1, y: 0.5, width: 0.1, height: 0.1 };
    const far2 = { x: 0.9, y: 0.5, width: 0.1, height: 0.1 };
    const result = snapMove({ x: 0.447, y: 0.1, width: 0.2, height: 0.1 }, [far, far2], THRESHOLD);
    expect(result.dx).toBe(0);
    expect(result.spacings).toEqual([]);
  });

  it("只有单侧邻居不吸附（缺口没有「相等」可言）", () => {
    const result = snapMove({ x: 0.447, y: 0.1, width: 0.2, height: 0.1 }, [A], THRESHOLD);
    expect(result.dx).toBe(0);
    expect(result.spacings).toEqual([]);
  });

  it("边吸附优先于间距吸附：两者都在阈值内时走边", () => {
    // A 中线 0.3 与左边界 0.305 差 0.005（吸附）；间距目标 0.31 差 0.005（也会吸附）
    const near = { x: 0.2, y: 0.1, width: 0.2, height: 0.1 }; // 三边 0.2 / 0.3 / 0.4
    const right = { x: 0.62, y: 0.1, width: 0.1, height: 0.1 };
    const result = snapMove({ x: 0.305, y: 0.1, width: 0.2, height: 0.1 }, [near, right], THRESHOLD);
    expect(result.dx).toBeCloseTo(-0.005, 6);
    expect(result.spacings).toEqual([]);
  });

  it("纵向缺口同理（axis=y，缺口画在元素中线宽度上）", () => {
    const top = { x: 0.1, y: 0.1, width: 0.1, height: 0.1 };
    const bottom = { x: 0.1, y: 0.9, width: 0.1, height: 0.1 };
    const result = snapMove({ x: 0.1, y: 0.447, width: 0.1, height: 0.2 }, [top, bottom], THRESHOLD);
    expect(result.dy).toBeCloseTo(0.003, 6);
    expect(result.spacings).toHaveLength(2);
    expect(result.spacings[0]?.axis).toBe("y");
    expect(result.spacings[0]?.gap).toBeCloseTo(0.25, 6);
    expect(result.spacings[1]?.gap).toBeCloseTo(0.25, 6);
  });

  it("按住修饰键时连间距吸附一起关掉", () => {
    const result = snapMove({ x: 0.447, y: 0.1, width: 0.2, height: 0.1 }, [A, B], THRESHOLD, {
      enabled: false,
    });
    expect(result).toEqual({ dx: 0, dy: 0, guides: [], spacings: [] });
  });
});
