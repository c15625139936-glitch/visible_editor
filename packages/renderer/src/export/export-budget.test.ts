/**
 * 导出口径（T40-i）：这几个数字以前散在三处、还会被"统一"成错的那一个。
 * 这里钉两件事——值本身，以及**两个队列阈值故意不等**这件事不许被顺手改掉。
 */
import { describe, expect, it } from "vitest";
import {
  EXPORT_BACKPRESSURE_POLL_MS,
  EXPORT_BACKPRESSURE_QUEUE_LIMIT,
  EXPORT_BENCH_QUEUE_LIMIT,
  EXPORT_BITRATE,
  EXPORT_FPS,
  frameBudgetMs,
} from "./export-budget.ts";

describe("导出预算常量", () => {
  it("帧率与码率是产品已确认的值（30fps / 2Mbps）", () => {
    expect(EXPORT_FPS).toBe(30);
    expect(EXPORT_BITRATE).toBe(2_000_000);
  });

  it("帧预算 = 1000/fps，1080p30 约 33.3ms", () => {
    expect(frameBudgetMs()).toBeCloseTo(33.333, 2);
    expect(frameBudgetMs(60)).toBeCloseTo(16.667, 2);
  });

  it("2Mbps@30fps 的单帧上限约 8.3KiB：实测 4.4KiB 说明码率不是当前约束", () => {
    const bytesPerFrameCeiling = EXPORT_BITRATE / 8 / EXPORT_FPS;
    expect(bytesPerFrameCeiling).toBeCloseTo(8333, 0);
    const measuredBytesPerFrame = 4.4 * 1024;
    expect(measuredBytesPerFrame).toBeLessThan(bytesPerFrameCeiling);
  });

  it("生产背压 8 / 基准 16：故意不等，谁想「统一」它们都会把一边弄错", () => {
    expect(EXPORT_BACKPRESSURE_QUEUE_LIMIT).toBe(8);
    expect(EXPORT_BENCH_QUEUE_LIMIT).toBe(16);
    expect(EXPORT_BENCH_QUEUE_LIMIT).toBeGreaterThan(EXPORT_BACKPRESSURE_QUEUE_LIMIT);
    // 基准阈值必须低于实测峰值（82/90），否则等于没开背压
    expect(EXPORT_BENCH_QUEUE_LIMIT).toBeLessThan(82);
  });

  it("轮询间隔是正数且不超过一帧预算：等太久会让编码器真的停转", () => {
    expect(EXPORT_BACKPRESSURE_POLL_MS).toBeGreaterThan(0);
    expect(EXPORT_BACKPRESSURE_POLL_MS).toBeLessThan(frameBudgetMs());
  });
});
