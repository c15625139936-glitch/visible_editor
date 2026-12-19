import { describe, expect, it } from "vitest";
import { Element } from "./element";

const image = {
  id: "i1",
  type: "image" as const,
  src: "https://example.com/a.png",
  transform: { x: 0.1, y: 0.1, width: 0.3, height: 0.2 },
  timing: { start: 0, duration: 3000 },
};

/** 只取解析后的 crop，成功返回对象、失败返回错误信息（便于断言用了哪条规则） */
function cropOf(patch: Record<string, unknown>): unknown {
  const parsed = Element.safeParse({ ...image, crop: patch });
  if (!parsed.success) return parsed.error.issues[0]?.message;
  return (parsed.data as { crop?: unknown }).crop;
}

describe("ImageElement.crop（T52 框内裁剪）", () => {
  it("缺省合法，且解析结果里没有 crop 键", () => {
    const parsed = Element.safeParse(image);
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect("crop" in parsed.data).toBe(false);
  });

  it("整图窗口（0,0,1,1）合法——它就是「没裁」，允许存", () => {
    expect(cropOf({ x: 0, y: 0, width: 1, height: 1 })).toEqual({ x: 0, y: 0, width: 1, height: 1 });
  });

  it("右下四分之一合法", () => {
    expect(cropOf({ x: 0.5, y: 0.5, width: 0.5, height: 0.5 })).toEqual({
      x: 0.5,
      y: 0.5,
      width: 0.5,
      height: 0.5,
    });
  });

  it("超出原图范围一律拒绝（x+w 或 y+h > 1）", () => {
    expect(typeof cropOf({ x: 0.6, y: 0, width: 0.5, height: 1 })).toBe("string");
    expect(typeof cropOf({ x: 0, y: 0.8, width: 1, height: 0.5 })).toBe("string");
  });

  it("浮点抖动放行：x+w 恰好超出 1 个 epsilon 不报错", () => {
    expect(cropOf({ x: 0.1 + 0.2, y: 0, width: 0.7, height: 1 })).toMatchObject({ width: 0.7 });
  });

  it("零宽/负宽/超小窗口拒绝（最小 0.02）", () => {
    expect(typeof cropOf({ x: 0, y: 0, width: 0, height: 1 })).toBe("string");
    expect(typeof cropOf({ x: 0, y: 0, width: -0.1, height: 1 })).toBe("string");
    expect(typeof cropOf({ x: 0, y: 0, width: 0.01, height: 1 })).toBe("string");
  });

  it("多余键被 strictObject 拒（拼错的字段不会静默失效）", () => {
    expect(typeof cropOf({ x: 0, y: 0, width: 1, height: 1, zoom: 2 })).toBe("string");
  });

  it("只有图片有 crop：文字元素塞 crop 被拒", () => {
    const text = {
      id: "t1",
      type: "text" as const,
      text: "hi",
      transform: { x: 0, y: 0, width: 0.3, height: 0.1 },
      timing: { start: 0, duration: 1000 },
    };
    const parsed = Element.safeParse({ ...text, crop: { x: 0, y: 0, width: 1, height: 1 } });
    expect(parsed.success).toBe(false);
  });
});
