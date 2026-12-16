/**
 * exportProgressText 用例（T37-c）。只钉文案口径：
 * idle/starting 保持原样（旧断言依赖它）、pct 四舍五入、framesTotal=0 不产出 NaN、
 * reason 只在非 null 时出现。
 */
import { describe, expect, it } from "vitest";

import type { ExportProgress } from "@repo/renderer";

import { exportProgressPercent, exportProgressText } from "./export-status";

function progress(overrides: Partial<ExportProgress> = {}): ExportProgress {
  return {
    phase: "encoding",
    framesTotal: 90,
    framesEncoded: 12,
    framesDropped: 0,
    elapsedMs: 1200,
    reason: null,
    ...overrides,
  };
}

describe("exportProgressText", () => {
  it("未开始且未导出 → idle（与旧文案逐字一致）", () => {
    expect(exportProgressText(null, false)).toBe("export=idle");
  });

  it("已按下导出但还没有进度 → starting（与旧文案逐字一致）", () => {
    expect(exportProgressText(null, true)).toBe("export=starting");
  });

  it("编码中：phase 原文 + 帧数 + 耗时 + pct + dropped", () => {
    expect(exportProgressText(progress(), false)).toBe(
      "export=encoding 12/90 1200ms pct=13 dropped=0",
    );
  });

  it("丢帧可见", () => {
    const text = exportProgressText(progress({ framesDropped: 3, framesEncoded: 9 }), true);
    expect(text).toContain("9/90");
    expect(text).toContain("dropped=3");
    expect(text).toContain("pct=10");
  });

  it("完成：pct=100", () => {
    const text = exportProgressText(progress({ phase: "done", framesEncoded: 90 }), true);
    expect(text).toBe("export=done 90/90 1200ms pct=100 dropped=0");
  });

  it("失败带 reason", () => {
    const text = exportProgressText(
      progress({ phase: "failed", reason: "muxer:closed" }),
      true,
    );
    expect(text).toBe("export=failed 12/90 1200ms pct=13 dropped=0 reason=muxer:closed");
  });

  it("framesTotal=0 时不产出 NaN", () => {
    const zero = progress({ phase: "rendering", framesTotal: 0, framesEncoded: 0, elapsedMs: 0 });
    expect(exportProgressPercent(zero)).toBe(0);
    expect(exportProgressText(zero, true)).toBe("export=rendering 0/0 0ms pct=0 dropped=0");
    expect(exportProgressText(zero, true)).not.toContain("NaN");
  });
});

describe("exportProgressPercent", () => {
  it("四舍五入到整数", () => {
    expect(exportProgressPercent(progress({ framesTotal: 3, framesEncoded: 1 }))).toBe(33);
    expect(exportProgressPercent(progress({ framesTotal: 3, framesEncoded: 2 }))).toBe(67);
  });

  it("编码数超过规划数时如实算出 >100（暴露规划算错，不静默夹取）", () => {
    expect(exportProgressPercent(progress({ framesTotal: 10, framesEncoded: 11 }))).toBe(110);
  });
});
