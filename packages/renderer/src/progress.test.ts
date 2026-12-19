/** T54：擦除 / 打字机两个 0–1 进度工具。 */
import { describe, expect, it } from "vitest";
import { clamp01, revealedChars, round4 } from "./progress";

describe("T54 进度工具", () => {
  it("clamp01 夹到 [0,1]，非有限数按 0", () => {
    expect(clamp01(-0.5)).toBe(0);
    expect(clamp01(0.42)).toBe(0.42);
    expect(clamp01(1.7)).toBe(1);
    expect(clamp01(Number.NaN)).toBe(0);
    expect(clamp01(Number.POSITIVE_INFINITY)).toBe(0);
  });

  it("round4 收掉浮点尾巴", () => {
    expect(round4(33.33333333)).toBe(33.3333);
    expect(round4(0.1 + 0.2)).toBe(0.3);
    expect(round4(100)).toBe(100);
  });

  it("revealedChars 按码点算，四舍五入", () => {
    expect(revealedChars("中文四字", 0)).toBe(0);
    expect(revealedChars("中文四字", 0.5)).toBe(2);
    expect(revealedChars("中文四字", 1)).toBe(4);
    // 0.6×4 = 2.4 → 2
    expect(revealedChars("中文四字", 0.6)).toBe(2);
    // 0.9×4 = 3.6 → 4
    expect(revealedChars("中文四字", 0.9)).toBe(4);
    // 超出范围先夹取，不会切出负数或越界的字符串
    expect(revealedChars("四字", 5)).toBe(2);
    expect(revealedChars("四字", -1)).toBe(0);
  });

  it("revealedChars 不把 emoji 切成半个", () => {
    const text = "a😀b";
    expect(Array.from(text)).toHaveLength(3);
    expect(revealedChars(text, 0.5)).toBe(2);
    // 切两刀只落在整字符上
    expect(Array.from(text).slice(0, revealedChars(text, 0.5)).join("")).toBe("a😀");
  });
});
