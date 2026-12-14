import { describe, expect, it } from "vitest";
import { alignPositions, distributePositions } from "./geometry";

const A = { x: 0.1, y: 0.1, width: 0.1, height: 0.1 };
const B = { x: 0.4, y: 0.5, width: 0.2, height: 0.1 };
const C = { x: 0.7, y: 0.2, width: 0.1, height: 0.2 };

describe("alignPositions", () => {
  it("left：全部贴到最左，y 不动", () => {
    const out = alignPositions([A, B, C], "left");
    expect(out.map((p) => p.x)).toEqual([0.1, 0.1, 0.1]);
    expect(out.map((p) => p.y)).toEqual([0.1, 0.5, 0.2]);
  });

  it("right：右边界对齐到最右，x 随宽度不同而不同", () => {
    const out = alignPositions([A, B, C], "right");
    expect(out[0]!.x).toBeCloseTo(0.7, 6);
    expect(out[1]!.x).toBeCloseTo(0.6, 6);
    expect(out[2]!.x).toBeCloseTo(0.7, 6);
  });

  it("hcenter：居中到包围盒中线 0.45", () => {
    const out = alignPositions([A, B, C], "hcenter");
    expect(out[0]!.x).toBeCloseTo(0.4, 6);
    expect(out[1]!.x).toBeCloseTo(0.35, 6);
    expect(out[2]!.x).toBeCloseTo(0.4, 6);
  });

  it("top 与 bottom 只动 y", () => {
    const top = alignPositions([A, B, C], "top");
    expect(top.map((p) => p.y)).toEqual([0.1, 0.1, 0.1]);
    expect(top.map((p) => p.x)).toEqual([0.1, 0.4, 0.7]);
    const bottom = alignPositions([A, B, C], "bottom");
    expect(bottom[0]!.y).toBeCloseTo(0.5, 6);
    expect(bottom[1]!.y).toBeCloseTo(0.5, 6);
    expect(bottom[2]!.y).toBeCloseTo(0.4, 6);
  });

  it("空集合返回空", () => {
    expect(alignPositions([], "left")).toEqual([]);
  });
});

describe("distributePositions", () => {
  it("等间隙：首尾不动，中间落在等分位置", () => {
    const boxes = [
      { x: 0.1, y: 0, width: 0.1, height: 0.1 },
      { x: 0.35, y: 0, width: 0.05, height: 0.1 },
      { x: 0.7, y: 0, width: 0.1, height: 0.1 },
    ];
    const out = distributePositions(boxes, "x");
    expect(out[0]!.x).toBeCloseTo(0.1, 6);
    expect(out[1]!.x).toBeCloseTo(0.425, 6);
    expect(out[2]!.x).toBeCloseTo(0.7, 6);
  });

  it("输入顺序与位置无关：按坐标排序后首尾固定", () => {
    const boxes = [
      { x: 0.7, y: 0, width: 0.1, height: 0.1 },
      { x: 0.1, y: 0, width: 0.1, height: 0.1 },
      { x: 0.35, y: 0, width: 0.05, height: 0.1 },
    ];
    const out = distributePositions(boxes, "x");
    expect(out[1]!.x).toBeCloseTo(0.1, 6);
    expect(out[2]!.x).toBeCloseTo(0.425, 6);
    expect(out[0]!.x).toBeCloseTo(0.7, 6);
  });

  it("少于 3 个原样返回", () => {
    const boxes = [A, B];
    expect(distributePositions(boxes, "y")).toEqual([
      { x: A.x, y: A.y },
      { x: B.x, y: B.y },
    ]);
  });
});
