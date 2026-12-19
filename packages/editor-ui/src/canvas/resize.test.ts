import { describe, expect, it } from "vitest";
import { lockAspect, resizeRotatedRect, resizeRect, snapResizeEdges, type ResizeRect } from "./resize";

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

describe("等比缩放（T51，E-02「默认等比缩放可解锁拉伸」）", () => {
  // 800×200 的横条：宽高比 4
  const bar: ResizeRect = { x: 100, y: 100, width: 800, height: 200 };
  const aspect = bar.width / bar.height;

  it("四个角都保持比例，且对角钉住不动", () => {
    const cases = [
      { anchor: { fx: 1, fy: 1 }, dx: 40, dy: 5 },
      { anchor: { fx: 0, fy: 0 }, dx: -40, dy: -5 },
      { anchor: { fx: 1, fy: 0 }, dx: 40, dy: -5 },
      { anchor: { fx: 0, fy: 1 }, dx: -40, dy: 5 },
    ] as const;
    for (const { anchor, dx, dy } of cases) {
      const next = resizeRect(bar, anchor, dx, dy, { aspect });
      expect(next.width / next.height).toBeCloseTo(aspect, 6);
    }
    // 右下角拖：左上角不动
    const br = resizeRect(bar, { fx: 1, fy: 1 }, 40, 5, { aspect });
    expect(br.x).toBe(100);
    expect(br.y).toBe(100);
    // 左上角拖：右下角不动
    const tl = resizeRect(bar, { fx: 0, fy: 0 }, -40, -5, { aspect });
    expect(tl.x + tl.width).toBeCloseTo(900, 6);
    expect(tl.y + tl.height).toBeCloseTo(300, 6);
  });

  it("主导轴按变化幅度判：横条往右下拖 50px 各一轴，高度变化更大 → 宽度跟着高度走", () => {
    // 宽 +50 = +6.25%，高 +50 = +25%：高度是主导轴，宽度应变成 250×4 = 1000
    const next = resizeRect(bar, { fx: 1, fy: 1 }, 50, 50, { aspect });
    expect(next.height).toBeCloseTo(250, 6);
    expect(next.width).toBeCloseTo(1000, 6);
  });

  it("边手柄不锁比例（那正是解锁拉伸的姿势）", () => {
    const right = resizeRect(bar, { fx: 1, fy: 0.5 }, 80, 0, { aspect });
    expect(right.width).toBe(880);
    expect(right.height).toBe(200);
    const bottom = resizeRect(bar, { fx: 0.5, fy: 1 }, 0, 80, { aspect });
    expect(bottom.width).toBe(800);
    expect(bottom.height).toBe(280);
  });

  it("缩到最小仍保持比例：两边一起被最小边长兜住，不会压成畸形", () => {
    const next = resizeRect(bar, { fx: 1, fy: 1 }, -2000, -2000, { aspect, minSize: 20 });
    expect(next.width / next.height).toBeCloseTo(aspect, 6);
    expect(next.width).toBeGreaterThanOrEqual(20 - 1e-9);
    expect(next.height).toBeGreaterThanOrEqual(20 - 1e-9);
  });

  it("aspect 非法（0 / NaN / 负数）视为没开等比，行为与不传一致", () => {
    for (const bad of [0, -3, Number.NaN]) {
      const next = resizeRect(bar, { fx: 1, fy: 1 }, 40, 5, { aspect: bad });
      expect(next).toEqual({ x: 100, y: 100, width: 840, height: 205 });
    }
  });

  it("旋转元素同样保持比例（局部轴换算后仍然锁）", () => {
    const next = resizeRotatedRect(bar, { fx: 1, fy: 1 }, 40, 30, 30, { aspect });
    expect(next.width / next.height).toBeCloseTo(aspect, 6);
  });

  it("lockAspect：吸附后按被吸住的那一轴反推另一轴，另一轴不留偏差", () => {
    // 宽度被吸到 900 → 高度必须是 225（260 那点杂值应被丢掉）
    const fixedW = lockAspect({ x: 100, y: 100, width: 900, height: 260 }, { fx: 1, fy: 1 }, aspect, "width");
    expect(fixedW.width).toBe(900);
    expect(fixedW.height).toBeCloseTo(225, 6);
    expect(fixedW.x).toBe(100);
    expect(fixedW.y).toBe(100);
    // 高度被吸到 180 → 宽度必须是 720（900 那点杂值应被丢掉）
    const fixedH = lockAspect({ x: 100, y: 100, width: 900, height: 180 }, { fx: 1, fy: 1 }, aspect, "height");
    expect(fixedH.height).toBe(180);
    expect(fixedH.width).toBeCloseTo(720, 6);
  });

  it("lockAspect：左/上角时反推后仍让对角钉住", () => {
    const snapped = { x: 260, y: 180, width: 640, height: 220 };
    const next = lockAspect(snapped, { fx: 0, fy: 0 }, aspect, "width");
    expect(next.width).toBe(640);
    expect(next.height).toBeCloseTo(160, 6);
    // 右下角（260+640, 180+220）不动
    expect(next.x + next.width).toBeCloseTo(900, 6);
    expect(next.y + next.height).toBeCloseTo(400, 6);
  });
});
