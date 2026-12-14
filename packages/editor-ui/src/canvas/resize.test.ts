import { describe, expect, it } from "vitest";
import { resizeRect, snapResizeEdges } from "./resize";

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
});
