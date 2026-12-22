/**
 * E-06a：形状的渐变填充（`fillMode` + `gradient`）契约用例。
 *
 * 最要紧的两条：
 * 1. **不写这两个键也合法**——仓里已有文档、夹具、legacy 语料里的形状只有
 *    `fill` 一个颜色，改必填就等于要一次迁移；
 * 2. **说了渐变就必须给渐变参数**——存得进库、显示不出来的文档比拒绝写入糟得多。
 */
import { describe, expect, it } from "vitest";
import { Element } from "./element";

const shape = {
  id: "s1",
  type: "shape" as const,
  shape: "rect" as const,
  transform: { x: 0.1, y: 0.1, width: 0.3, height: 0.3 },
  timing: { start: 0, duration: 3000 },
};

const gradient = { type: "linear" as const, from: "#3B82F6", to: "#9333EA" };

describe("形状渐变填充（E-06a）", () => {
  it("两个键都缺席也合法，且解析后不凭空多出键（老文档零迁移）", () => {
    const parsed = Element.safeParse({ ...shape, fill: "#FF0000" });
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect("fillMode" in parsed.data).toBe(false);
    expect("gradient" in parsed.data).toBe(false);
    expect(parsed.data).toMatchObject({ fill: "#FF0000" });
  });

  it("渐变的 angle 省略时补 0（从左到右）", () => {
    const parsed = Element.safeParse({ ...shape, fillMode: "gradient", gradient });
    expect(parsed.success).toBe(true);
    if (!parsed.success || parsed.data.type !== "shape") return;
    expect(parsed.data.gradient).toMatchObject({ ...gradient, angle: 0 });
  });

  it("渐变模式下缺 gradient：拒绝，且 issue 落在 gradient 路径上", () => {
    const parsed = Element.safeParse({ ...shape, fillMode: "gradient" });
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(parsed.error.issues.map((issue) => issue.path.join("."))).toContain("gradient");
    expect(parsed.error.issues[0]?.message).toContain("渐变");
  });

  it("纯色模式带着 gradient 也合法（切回纯色时不丢调好的渐变）", () => {
    const parsed = Element.safeParse({ ...shape, fillMode: "solid", gradient });
    expect(parsed.success).toBe(true);
    if (!parsed.success || parsed.data.type !== "shape") return;
    expect(parsed.data.gradient).toMatchObject(gradient);
  });

  it("angle 越界（360 / -1）与非整数一律拒绝", () => {
    for (const angle of [360, -1, 45.5]) {
      const parsed = Element.safeParse({
        ...shape,
        fillMode: "gradient",
        gradient: { ...gradient, angle },
      });
      expect(parsed.success, `angle=${String(angle)} 不该通过`).toBe(false);
    }
  });

  it("两端颜色必须是合法 #hex", () => {
    const parsed = Element.safeParse({
      ...shape,
      fillMode: "gradient",
      gradient: { ...gradient, to: "purple" },
    });
    expect(parsed.success).toBe(false);
  });

  it("渐变对象是 strictObject：多色停靠点 stops 会被拒（这版只做两色）", () => {
    const parsed = Element.safeParse({
      ...shape,
      fillMode: "gradient",
      gradient: { ...gradient, stops: [{ offset: 0, color: "#000000" }] },
    });
    expect(parsed.success).toBe(false);
  });

  it("fillMode 只认 solid / gradient 两个字面量", () => {
    const parsed = Element.safeParse({ ...shape, fillMode: "radial", gradient });
    expect(parsed.success).toBe(false);
  });
});
