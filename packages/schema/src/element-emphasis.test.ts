/**
 * `Element.emphasis`（`A-03`）的 schema 契约。
 *
 * 判据只有两条：四个预设名都收；其他值一律拒（strictObject + enum 一起生效）。
 * 之所以单独测，是因为强调是"元素上的声明"而不是关键帧轨——它不走 `animations` 的
 * 校验路径，没有别的用例会覆盖到。
 */
import { describe, expect, it } from "vitest";
import { Element } from "./element";

const base = {
  id: "e1",
  type: "image",
  src: "https://example.com/a.png",
  transform: { x: 0.1, y: 0.1, width: 0.3, height: 0.3, rotation: 0 },
  timing: { start: 0, duration: 2000 },
};

describe("Element.emphasis", () => {
  it("四个预设都收，且原样保留", () => {
    for (const preset of ["pulse", "shake", "blink", "float"] as const) {
      const parsed = Element.safeParse({ ...base, emphasis: preset });
      expect(parsed.success).toBe(true);
      if (parsed.success) expect(parsed.data.emphasis).toBe(preset);
    }
  });

  it("缺席 = 不动，且不会凭空补一个键", () => {
    const parsed = Element.safeParse(base);
    expect(parsed.success).toBe(true);
    if (parsed.success) expect("emphasis" in parsed.data).toBe(false);
  });

  it("未知预设名被拒（写成别的词而不是静默忽略）", () => {
    const parsed = Element.safeParse({ ...base, emphasis: "bounce" });
    expect(parsed.success).toBe(false);
  });
});
