import { describe, expect, it } from "vitest";
import { cropToBoxStyles, percent } from "./crop";

describe("框内裁剪的样式换算（T52）", () => {
  it("整图（0,0,1,1）等于什么都没裁：100% 铺满、不偏移", () => {
    const { wrapper, inner } = cropToBoxStyles({ x: 0, y: 0, width: 1, height: 1 });
    expect(wrapper).toMatchObject({ position: "relative", width: "100%", height: "100%", overflow: "hidden" });
    expect(inner).toMatchObject({ left: "0%", top: "0%", width: "100%", height: "100%" });
  });

  it("取右下四分之一：放大 2 倍，向左上各退 100%", () => {
    const { inner } = cropToBoxStyles({ x: 0.5, y: 0.5, width: 0.5, height: 0.5 });
    expect(inner.width).toBe("200%");
    expect(inner.height).toBe("200%");
    // -0.5 / 0.5 · 100 = -100%
    expect(inner.left).toBe("-100%");
    expect(inner.top).toBe("-100%");
  });

  it("窗口的长宽各自换算，互不干扰", () => {
    const { inner } = cropToBoxStyles({ x: 0.1, y: 0.2, width: 0.5, height: 0.25 });
    expect(inner.width).toBe("200%");
    expect(inner.height).toBe("400%");
    // -0.1/0.5 = -20%；-0.2/0.25 = -80%
    expect(inner.left).toBe("-20%");
    expect(inner.top).toBe("-80%");
  });

  it("不写 max-width/max-height：默认 100% 会把放大失效", () => {
    const { inner } = cropToBoxStyles({ x: 0, y: 0, width: 0.5, height: 0.5 });
    expect(inner.maxWidth).toBe("none");
    expect(inner.maxHeight).toBe("none");
  });

  it("percent 保留 4 位并按四舍五入收敛", () => {
    expect(percent(1 / 3 * 100)).toBe("33.3333%");
    expect(percent(-1 / 3 * 100)).toBe("-33.3333%");
    expect(percent(0)).toBe("0%");
  });
});
