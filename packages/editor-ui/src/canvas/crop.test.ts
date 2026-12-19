import { describe, expect, it } from "vitest";
import {
  composeCrop,
  cropFromCorners,
  FULL_CROP,
  isFullCrop,
  MIN_CROP,
  pickToPercent,
} from "./crop";

describe("cropFromCorners（指针两点 → 可见区里的框）", () => {
  it("左上往右下拖", () => {
    expect(cropFromCorners({ x: 0.2, y: 0.3 }, { x: 0.6, y: 0.7 })).toEqual({
      x: 0.2,
      y: 0.3,
      width: 0.4,
      height: 0.4,
    });
  });

  it("右下往左上拖得到同一个框（两点排序）", () => {
    expect(cropFromCorners({ x: 0.6, y: 0.7 }, { x: 0.2, y: 0.3 })).toEqual({
      x: 0.2,
      y: 0.3,
      width: 0.4,
      height: 0.4,
    });
  });

  it("越界部分被夹回框内（拖到外面不算负坐标）", () => {
    expect(cropFromCorners({ x: -0.5, y: -0.2 }, { x: 1.8, y: 1.4 })).toEqual(FULL_CROP);
  });

  it("只点了一下（零面积）也给最小窗口，落点贴着边界时往里长", () => {
    const pick = cropFromCorners({ x: 1, y: 1 }, { x: 1, y: 1 });
    expect(pick.width).toBeCloseTo(MIN_CROP, 6);
    expect(pick.height).toBeCloseTo(MIN_CROP, 6);
    expect(pick.x + pick.width).toBeCloseTo(1, 6);
    expect(pick.y + pick.height).toBeCloseTo(1, 6);
  });

  it("细长拖动：宽度够但高度被最小值兜住", () => {
    const pick = cropFromCorners({ x: 0.1, y: 0.5 }, { x: 0.9, y: 0.5001 });
    expect(pick.width).toBeCloseTo(0.8, 6);
    expect(pick.height).toBeCloseTo(MIN_CROP, 6);
  });
});

describe("composeCrop（已经裁过的图再裁一刀 = 一次）", () => {
  it("整图里取右下四分之一", () => {
    const pick = { x: 0.5, y: 0.5, width: 0.5, height: 0.5 };
    expect(composeCrop(FULL_CROP, pick)).toEqual({ x: 0.5, y: 0.5, width: 0.5, height: 0.5 });
  });

  it("同一个窗口裁两次等于裁一次（含偏移）", () => {
    const base = { x: 0.2, y: 0.1, width: 0.6, height: 0.8 };
    const once = composeCrop(base, { x: 0.5, y: 0.5, width: 0.5, height: 0.5 });
    // 在 once 里再取整个可见区 = 不变
    const twice = composeCrop(once, FULL_CROP);
    expect(twice).toEqual(once);
    expect(once).toEqual({ x: 0.5, y: 0.5, width: 0.3, height: 0.4 });
  });

  it("复合结果的左上角落在 base 的坐标系里，不是绝对 0", () => {
    const base = { x: 0.1, y: 0.2, width: 0.4, height: 0.4 };
    const out = composeCrop(base, { x: 0.5, y: 0.25, width: 0.5, height: 0.5 });
    expect(out.x).toBeCloseTo(0.3, 6);
    expect(out.y).toBeCloseTo(0.3, 6);
    expect(out.width).toBeCloseTo(0.2, 6);
    expect(out.height).toBeCloseTo(0.2, 6);
  });
});

describe("辅助", () => {
  it("isFullCrop：缺省与整图都算没裁", () => {
    expect(isFullCrop(undefined)).toBe(true);
    expect(isFullCrop(FULL_CROP)).toBe(true);
    expect(isFullCrop({ x: 0, y: 0, width: 1, height: 0.99 })).toBe(false);
  });

  it("pickToPercent：给浮层画虚线框", () => {
    expect(pickToPercent({ x: 0.25, y: 0.5, width: 0.5, height: 0.25 })).toEqual({
      left: "25%",
      top: "50%",
      width: "50%",
      height: "25%",
    });
  });
});
