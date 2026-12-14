import { describe, expect, it } from "vitest";
import { resizeRotatedRect,
  resizeRect, snapResizeEdges } from "./resize";

const R = { x: 0.1, y: 0.1, width: 0.1, height: 0.1 };
const MIN = { minSize: 0.02 };

describe("resizeRect（手柄改边）", () => {
  it("右下角拖动：只加宽高，左上角不动", () => {
    const out = resizeRect(R, { fx: 1, fy: 1 }, 0.1, 0.1);
    expect(out.x).toBeCloseTo(0.1, 6);
    expect(out.width).toBeCloseTo(0.2, 6);
    expect(out.height).toBeCloseTo(0.2, 6);
  });

  it("左上角拖动：右下角固定，宽高变小", () => {
    const out = resizeRect(R, { fx: 0, fy: 0 }, 0.05, 0.05, MIN);
    expect(out.x).toBeCloseTo(0.15, 6);
    expect(out.y).toBeCloseTo(0.15, 6);
    expect(out.width).toBeCloseTo(0.05, 6);
    expect(out.height).toBeCloseTo(0.05, 6);
  });

  it("越过对边：夹到最小边长，且对边纹丝不动", () => {
    const out = resizeRect(R, { fx: 0, fy: 0 }, 0.2, 0.2, MIN);
    expect(out.width).toBeCloseTo(0.02, 6);
    expect(out.x + out.width).toBeCloseTo(0.2, 6);
    expect(out.height).toBeCloseTo(0.02, 6);
    expect(out.y + out.height).toBeCloseTo(0.2, 6);
  });

  it("边中点手柄只改一个方向", () => {
    const out = resizeRect(R, { fx: 0.5, fy: 0 }, 0.1, 0.05, MIN);
    expect(out.x).toBeCloseTo(0.1, 6);
    expect(out.width).toBeCloseTo(0.1, 6);
    expect(out.y).toBeCloseTo(0.15, 6);
    expect(out.height).toBeCloseTo(0.05, 6);
  });
});

describe("snapResizeEdges（被拖边吸附）", () => {
  const OTHER = { x: 0.51, y: 0.4, width: 0.1, height: 0.1 };
  const THRESHOLD = 0.008;

  it("右边距目标 0.006 时吸到目标边，宽度随之变化", () => {
    const rect = { x: 0.404, y: 0.1, width: 0.1, height: 0.1 };
    const out = snapResizeEdges(rect, { fx: 1, fy: 0.5 }, [OTHER], THRESHOLD);
    expect(out.rect.x).toBeCloseTo(0.404, 6);
    expect(out.rect.width).toBeCloseTo(0.106, 6);
    expect(out.guides.x).toEqual([0.51]);
  });

  it("左边距目标 0.006 时吸到目标边，x 与宽同时变化", () => {
    const rect = { x: 0.106, y: 0.1, width: 0.1, height: 0.1 };
    const other = { x: 0.1, y: 0.4, width: 0.2, height: 0.1 };
    const out = snapResizeEdges(rect, { fx: 0, fy: 0.5 }, [other], THRESHOLD);
    expect(out.rect.x).toBeCloseTo(0.1, 6);
    expect(out.rect.width).toBeCloseTo(0.106, 6);
    expect(out.guides.x).toEqual([0.1]);
  });

  it("enabled:false 与阈值非正一律不吸", () => {
    const rect = { x: 0.106, y: 0.1, width: 0.1, height: 0.1 };
    const other = { x: 0.1, y: 0.4, width: 0.2, height: 0.1 };
    expect(snapResizeEdges(rect, { fx: 0, fy: 0.5 }, [other], THRESHOLD, { enabled: false })).toEqual({
      rect,
      guides: { x: [], y: [] },
    });
    expect(snapResizeEdges(rect, { fx: 0, fy: 0.5 }, [other], 0)).toEqual({ rect, guides: { x: [], y: [] } });
  });

  it("像素空间：bounds 传 [0,W]/[0,H] 时按像素吸画布边", () => {
    const rect = { x: 1269, y: 100, width: 5, height: 5 };
    const out = snapResizeEdges(rect, { fx: 1, fy: 0.5 }, [], 10, {
      bounds: { x: [0, 1280], y: [0, 720] },
    });
    expect(out.rect.width).toBeCloseTo(11, 6);
    expect(out.guides.x).toEqual([1280]);
  });

  it("旋转 0° 与轴对齐版本等价", () => {
    const rect = { x: 10, y: 20, width: 100, height: 50 };
    const anchors = [
      { fx: 0, fy: 0 },
      { fx: 1, fy: 0.5 },
      { fx: 0.5, fy: 1 },
    ] as const;
    for (const anchor of anchors) {
      expect(resizeRotatedRect(rect, anchor, 12, -9, 0)).toEqual(resizeRect(rect, anchor, 12, -9));
    }
  });

  it("旋转 90° 时世界横拖只改高度（局部 y 轴朝世界 -x）", () => {
    const out = resizeRotatedRect({ x: 0, y: 0, width: 100, height: 50 }, { fx: 0.5, fy: 0 }, -40, 0, 90);
    expect(out.width).toBeCloseTo(100, 6);
    expect(out.height).toBeCloseTo(10, 6);
  });

  it("上边中点拖拽时，下边中点在世界上不动（90°）", () => {
    const rect = { x: 0, y: 0, width: 100, height: 50 };
    const out = resizeRotatedRect(rect, { fx: 0.5, fy: 0 }, -40, 0, 90);
    const c0 = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    const before = { x: c0.x - 25, y: c0.y };
    const c1 = { x: out.x + out.width / 2, y: out.y + out.height / 2 };
    const after = { x: c1.x - 5, y: c1.y };
    expect(after.x).toBeCloseTo(before.x, 6);
    expect(after.y).toBeCloseTo(before.y, 6);
  });

  it("右下角拖拽时，左上角在世界上不动（90°）", () => {
    const rect = { x: 0, y: 0, width: 100, height: 50 };
    const out = resizeRotatedRect(rect, { fx: 1, fy: 1 }, 0, 40, 90);
    expect(out.width).toBeCloseTo(140, 6);
    expect(out.height).toBeCloseTo(50, 6);
    const c1 = { x: out.x + out.width / 2, y: out.y + out.height / 2 };
    expect((c1.x + 25) - 75).toBeCloseTo(0, 6);
    expect((c1.y - 70) - -25).toBeCloseTo(0, 6);
  });

  it("最小边长在旋转空间里同样生效", () => {
    const out = resizeRotatedRect({ x: 0, y: 0, width: 100, height: 50 }, { fx: 1, fy: 1 }, -400, -400, 45);
    expect(out.width).toBeGreaterThan(0);
    expect(out.height).toBeGreaterThan(0);
  });
});
