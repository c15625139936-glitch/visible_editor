import { describe, expect, it } from "vitest";
import { snapMove } from "./snap";

const THRESHOLD = 0.008;
const OTHER = { x: 0.1, y: 0.1, width: 0.2, height: 0.2 };

describe("snapMove（CAN-09 吸附计算）", () => {
  it("阈值内把右边界吸到相邻元素左边界，并给出参考线", () => {
    const result = snapMove({ x: 0.108, y: 0.45, width: 0.1, height: 0.1 }, [OTHER], THRESHOLD);
    expect(result.dx).toBeCloseTo(-0.008, 6);
    expect(result.dy).toBe(0);
    expect(result.guides.x).toEqual([0.1]);
  });

  it("超出阈值不吸附，也不给参考线", () => {
    const result = snapMove({ x: 0.12, y: 0.45, width: 0.1, height: 0.1 }, [OTHER], THRESHOLD);
    expect(result.dx).toBe(0);
    expect(result.guides.x).toEqual([]);
  });

  it("能吸到画布边界 0", () => {
    const result = snapMove({ x: 0.004, y: 0.7, width: 0.1, height: 0.1 }, [], THRESHOLD);
    expect(result.dx).toBeCloseTo(-0.004, 6);
    expect(result.guides.x).toEqual([0]);
  });

  it("x 与 y 独立命中（互不牵连）", () => {
    const result = snapMove({ x: 0.5, y: 0.104, width: 0.1, height: 0.1 }, [OTHER], THRESHOLD);
    expect(result.dx).toBe(0);
    expect(result.dy).toBeCloseTo(-0.004, 6);
    expect(result.guides.y).toEqual([0.1]);
  });

  it("enabled:false（按住修饰键）时一律不动", () => {
    const result = snapMove({ x: 0.108, y: 0.104, width: 0.1, height: 0.1 }, [OTHER], THRESHOLD, {
      enabled: false,
    });
    expect(result).toEqual({ dx: 0, dy: 0, guides: { x: [], y: [] } });
  });

  it("阈值非正时不吸附", () => {
    const result = snapMove({ x: 0.101, y: 0.101, width: 0.1, height: 0.1 }, [OTHER], 0);
    expect(result.dx).toBe(0);
    expect(result.dy).toBe(0);
  });
});
