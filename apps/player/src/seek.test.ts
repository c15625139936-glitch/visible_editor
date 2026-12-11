import { describe, expect, it } from "vitest";
import { clampSeekMs } from "./seek";

describe("clampSeekMs", () => {
  it("区间内原样返回，小数取整", () => {
    expect(clampSeekMs(7000, 10000)).toBe(7000);
    expect(clampSeekMs(7000.4, 10000)).toBe(7000);
    expect(clampSeekMs(7000.6, 10000)).toBe(7001);
  });

  it("上界是 totalMs-1，不是 totalMs", () => {
    expect(clampSeekMs(9999, 10000)).toBe(9999);
    expect(clampSeekMs(10000, 10000)).toBe(9999);
    expect(clampSeekMs(1000000000, 10000)).toBe(9999);
  });

  it("下界 0 与非有限值", () => {
    expect(clampSeekMs(-1, 10000)).toBe(0);
    expect(clampSeekMs(-999, 10000)).toBe(0);
    expect(clampSeekMs(Number.NaN, 10000)).toBe(0);
    expect(clampSeekMs(Number.POSITIVE_INFINITY, 10000)).toBe(0);
    expect(clampSeekMs(Number.NEGATIVE_INFINITY, 10000)).toBe(0);
  });

  it("空文档（totalMs <= 0）恒返 0", () => {
    expect(clampSeekMs(0, 0)).toBe(0);
    expect(clampSeekMs(5, 0)).toBe(0);
    expect(clampSeekMs(5, -100)).toBe(0);
  });
});
