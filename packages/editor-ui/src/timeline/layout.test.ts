import { describe, expect, it } from "vitest";
import {
  DEFAULT_PX_PER_MS,
  MIN_TICK_PX,
  OVERSCAN_PX,
  TIMELINE_ZOOM,
  clampPxPerMs,
  msToPx,
  pxToMs,
  rulerStepMs,
  sceneStarts,
  timelineTotalMs,
  visibleWindow,
} from "./layout";

const SCENES = [{ duration: 500 }, { duration: 700 }, { duration: 800 }];

describe("时间轴换算（T28-a）", () => {
  it("场景起点是前缀和，作品总时长是各场景时长之和", () => {
    expect(sceneStarts(SCENES)).toEqual([0, 500, 1200]);
    expect(timelineTotalMs(SCENES)).toBe(2000);
  });

  it("缩放进界：非法输入退缺省，越界夹到上下限", () => {
    expect(clampPxPerMs(0)).toBe(DEFAULT_PX_PER_MS);
    expect(clampPxPerMs(-1)).toBe(DEFAULT_PX_PER_MS);
    expect(clampPxPerMs(Number.NaN)).toBe(DEFAULT_PX_PER_MS);
    expect(clampPxPerMs(1e9)).toBe(TIMELINE_ZOOM.maxPxPerMs);
    expect(clampPxPerMs(1e-9)).toBe(TIMELINE_ZOOM.minPxPerMs);
  });

  it("毫秒换像素是单次乘法，像素回毫秒取整且不为负", () => {
    expect(msToPx(1000, 0.08)).toBeCloseTo(80, 6);
    expect(pxToMs(80, 0.08)).toBe(1000);
    expect(pxToMs(-40, 0.08)).toBe(0);
  });

  it("可视窗口把滚动位置换成毫秒区间，两侧各留余量", () => {
    expect(visibleWindow(0, 800, 0.08, 0)).toEqual({ startMs: 0, endMs: 10000 });
    expect(visibleWindow(4000, 800, 0.08, OVERSCAN_PX)).toEqual({
      startMs: 48500,
      endMs: 61500,
    });
  });

  it("刻度步长随缩放切换，间距不小于 48 像素", () => {
    expect(rulerStepMs(0.08)).toBe(1000);
    expect(rulerStepMs(8)).toBe(100);
    expect(rulerStepMs(0.02)).toBe(5000);
    for (const ratio of [0.02, 0.08, 0.5, 8]) {
      expect(rulerStepMs(ratio) * ratio).toBeGreaterThanOrEqual(MIN_TICK_PX);
    }
  });
});
