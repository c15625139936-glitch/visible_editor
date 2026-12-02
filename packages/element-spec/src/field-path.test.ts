/**
 * 字段路径读写用例（X04 验收 4–6，附 get 探测）。
 * 核心断言是**引用语义**：结构共享的分支引用必须不变，
 * 这是撤销栈（T14）能否拿到稳定前后快照的前提。
 */
import { describe, expect, it } from "vitest";
import { createElement } from "./factory";
import { getFieldValue, setFieldValue } from "./field-path";

// 注册由 createElement 所在的包入口触发；直接 import factory 不含 elements，
// 这里显式引入一次（模块图内幂等）。
import "./elements";

const base = createElement("text", undefined, { id: "fp-1" });

/** 跑 fn 并返回它抛出的错误消息；未抛错则用例失败 */
function captureError(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error("预期抛错，但函数正常返回了");
}

describe("getFieldValue / setFieldValue", () => {
  it("set transform.x：路径分支引用变，style / timing 引用不变", () => {
    const next = setFieldValue(base, "transform.x", 0.5);
    expect(next).not.toBe(base);
    expect(next.transform).not.toBe(base.transform);
    expect(next.transform.x).toBe(0.5);
    expect(next.transform.y).toBe(base.transform.y);
    expect(next.style).toBe(base.style);
    expect(next.timing).toBe(base.timing);
  });

  it("set style.fontSize：style 变，transform 引用不变", () => {
    const next = setFieldValue(base, "style.fontSize", 20);
    expect(next.style).not.toBe(base.style);
    expect(next.style.fontSize).toBe(20);
    expect(next.transform).toBe(base.transform);
    // 原对象不被修改
    expect(base.style.fontSize).toBe(48);
  });

  it("非法 path 抛错，错误信息列出该元素全部合法 key", () => {
    const message = captureError(() => setFieldValue(base, "style.nope", 1));
    expect(message).toContain("非法字段路径");
    // 合法 key 全量在错误里，方便面板开发者定位
    expect(message).toContain("style.fontSize");
    expect(message).toContain("transform.rotation");
    expect(message).toContain("locked");
  });

  it("get 探测：命中返回值，未命中返回 undefined 且不抛错", () => {
    expect(getFieldValue(base, "style.color")).toBe("#111111");
    expect(getFieldValue(base, "style.nope")).toBeUndefined();
    expect(getFieldValue(base, "text.nested.deeper")).toBeUndefined();
    expect(getFieldValue(base, "audio[0]")).toBeUndefined();
  });

  it("数组下标 path 一律拒绝", () => {
    expect(() => setFieldValue(base, "elements[0]", 1)).toThrow(/非法字段路径/);
  });
});
