/**
 * 帧序列规划用例（X07 验收）。纯算术，无需任何 DOM / 时钟替身。
 */
import { describe, expect, it } from "vitest";
import { planFrames, totalDuration } from "./frames";

describe("planFrames", () => {
  it("帧数 = ceil(duration / 1000 · fps)", () => {
    expect(planFrames({ duration: 1000, fps: 30 })).toHaveLength(30);
    expect(planFrames({ duration: 1500, fps: 24 })).toHaveLength(36);
    expect(planFrames({ duration: 1000, fps: 25 })).toHaveLength(25);
    // 0.999s @30 → 29.97 帧，向上取整为 30 帧
    expect(planFrames({ duration: 999, fps: 30 })).toHaveLength(30);
  });

  it("序列严格单调递增，且全部是整数毫秒", () => {
    for (const fps of [12, 24, 25, 30, 60]) {
      const frames = planFrames({ duration: 3210, fps });
      expect(frames.length).toBeGreaterThan(0);
      frames.forEach((t, index) => {
        expect(Number.isInteger(t)).toBe(true);
        if (index > 0) expect(t).toBeGreaterThan(frames[index - 1] as number);
      });
      // 帧距与 1000/fps 的偏差不超过 1ms（向上取整带来的）
      frames.slice(1).forEach((t, index) => {
        expect(t - (frames[index] as number)).toBeLessThanOrEqual(Math.ceil(1000 / fps));
      });
    }
  });

  it("末帧严格小于 duration", () => {
    for (const [duration, fps] of [
      [1000, 30],
      [1500, 24],
      [999, 60],
      [100, 25],
      [3_600_000, 12],
    ] as const) {
      const frames = planFrames({ duration, fps });
      const last = frames[frames.length - 1];
      expect(last).toBeDefined();
      expect(last!).toBeLessThan(duration);
    }
  });

  it("非整数的帧点向上取整（fps=3 → 0 / 334 / 667）", () => {
    expect(planFrames({ duration: 1000, fps: 3 })).toEqual([0, 334, 667]);
    // fps=24 的 41.666…ms 落在 42
    expect(planFrames({ duration: 100, fps: 24 }).slice(0, 3)).toEqual([0, 42, 84]);
  });

  it("会让序列退化的入参返回空数组，不抛错也不空转", () => {
    expect(planFrames({ duration: 0, fps: 30 })).toEqual([]);
    expect(planFrames({ duration: -100, fps: 30 })).toEqual([]);
    expect(planFrames({ duration: 1000, fps: 0 })).toEqual([]);
    expect(planFrames({ duration: Number.NaN, fps: 30 })).toEqual([]);
    expect(planFrames({ duration: 1000, fps: Number.POSITIVE_INFINITY })).toEqual([]);
  });

  it("超高帧率下相邻帧撞在同一整数毫秒时去重", () => {
    // 1ms 时长、3000fps：帧点全是 0 或越界，只留得住第 0 帧
    expect(planFrames({ duration: 1, fps: 3000 })).toEqual([0]);
  });
});

describe("totalDuration", () => {
  it("场景首尾相接，总长等于各场景时长之和", () => {
    expect(
      totalDuration({
        scenes: [{ duration: 1000 }, { duration: 2500 }, { duration: 500 }],
      }),
    ).toBe(4000);
    expect(totalDuration({ scenes: [] })).toBe(0);
  });
});
