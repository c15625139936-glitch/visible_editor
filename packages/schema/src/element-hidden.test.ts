/**
 * T49：Element.hidden 的契约用例。
 *
 * 关键只有三条：不写这个键也能过（老文档不迁移）、写了必须是布尔、写 true 保得住。
 * 之所以强调"不写也能过"：仓里 20 多处元���字面量都没有这个键，
 * 一旦改成必填，类型层会把它们全部打红。
 */
import { describe, expect, it } from "vitest";
import { Element } from "./element";

const base = {
  id: "t1",
  type: "text" as const,
  text: "hi",
  transform: { x: 0.1, y: 0.1, width: 0.3, height: 0.2 },
  timing: { start: 0, duration: 3000 },
  style: { fontSize: 32 },
};

describe("ImageElement 静态视觉（T50）", () => {
  const image = {
    id: "i1",
    type: "image" as const,
    src: "https://example.com/a.png",
    transform: { x: 0.1, y: 0.1, width: 0.3, height: 0.2 },
    timing: { start: 0, duration: 3000 },
  };

  it("六个键全缺席也合法（老文档零迁移）", () => {
    const parsed = Element.safeParse(image);
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    for (const key of ["radius", "borderWidth", "borderColor", "brightness", "contrast", "saturation"]) {
      expect(key in parsed.data).toBe(false);
    }
  });

  it("给了就原样保留", () => {
    const parsed = Element.safeParse({
      ...image,
      radius: 0.25,
      borderWidth: 6,
      borderColor: "#FF0000",
      brightness: 0.8,
      contrast: 1.4,
      saturation: 2,
    });
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(parsed.data).toMatchObject({
      radius: 0.25,
      borderWidth: 6,
      borderColor: "#FF0000",
      brightness: 0.8,
      contrast: 1.4,
      saturation: 2,
    });
  });

  it("越界一律拒绝（圆角 0.5 上限、边框 50、滤镜 2）", () => {
    expect(Element.safeParse({ ...image, radius: 0.51 }).success).toBe(false);
    expect(Element.safeParse({ ...image, radius: -0.1 }).success).toBe(false);
    expect(Element.safeParse({ ...image, borderWidth: 51 }).success).toBe(false);
    expect(Element.safeParse({ ...image, brightness: 2.1 }).success).toBe(false);
    expect(Element.safeParse({ ...image, borderColor: "red" }).success).toBe(false);
  });

  it("只有图片有这几个键：文字元素塞 radius 会被 strictObject 拒", () => {
    expect(Element.safeParse({ ...base, radius: 0.2 }).success).toBe(false);
  });
});

describe("Element.hidden（T49）", () => {
  it("不写 hidden 也合法，解析后该键不存在（没有默认值）", () => {
    const parsed = Element.safeParse(base);
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(parsed.data.hidden).toBeUndefined();
    expect("hidden" in parsed.data).toBe(false);
  });

  it("hidden:true / false 原样保留", () => {
    for (const hidden of [true, false]) {
      const parsed = Element.safeParse({ ...base, hidden });
      expect(parsed.success).toBe(true);
      if (!parsed.success) return;
      expect(parsed.data.hidden).toBe(hidden);
    }
  });

  it("非布尔值被拒（strictObject 不会把字符串 true 当成 true）", () => {
    expect(Element.safeParse({ ...base, hidden: "yes" }).success).toBe(false);
    expect(Element.safeParse({ ...base, hidden: 1 }).success).toBe(false);
  });

  it("旧文档（没有 hidden）解析后不做任何改写，其余字段不变", () => {
    const parsed = Element.safeParse(base);
    if (!parsed.success) throw new Error("fixture 不合法");
    expect(parsed.data.transform).toEqual({ x: 0.1, y: 0.1, width: 0.3, height: 0.2, rotation: 0 });
    expect(Object.keys(parsed.data)).not.toContain("hidden");
  });
});
