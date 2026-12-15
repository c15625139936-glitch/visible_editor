/** T26-c3 值未变判定：纯函数，不起浏览器。 */
import { describe, expect, it } from "vitest";
import { sameTransform, sameValue } from "./value-guards.ts";

describe("T26-c3 值未变判定", () => {
  it("容差内算没变，1e-3 算真变化", () => {
    expect(sameValue(0.1, 0.1 + 1e-12)).toBe(true);
    expect(sameValue(0.1, 0.1 + 1e-3)).toBe(false);
    expect(sameValue("a", "a")).toBe(true);
    expect(sameValue("a", "b")).toBe(false);
  });

  it("几何四值：全近等才算没变，任一差就有变化", () => {
    const a = { x: 0.1, y: 0.2, width: 0.3, height: 0.4 };
    expect(sameTransform(a, { ...a })).toBe(true);
    expect(sameTransform(a, { ...a, height: 0.401 })).toBe(false);
  });
});
