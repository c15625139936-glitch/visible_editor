/**
 * 渲染器注册表用例（X06 验收 7 + 注册契约）。
 * 注册表与 element-spec 的规格注册表同构：重复注册抛错、未知 type 返回 undefined。
 */
import { describe, expect, it } from "vitest";
import { listElementSpecs } from "@repo/element-spec";
import {
  getElementRenderer,
  listElementRenderers,
  registerElementRenderer,
} from "./registry";
import { textRenderer } from "./text";
// 触发四个渲染器注册（与消费方走包入口的路径等价）
import "./index";

/** 跑 fn 并返回它抛出的错误消息；未抛错则用例失败 */
function captureError(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error("预期抛错，但函数正常返回了");
}

describe("元素渲染器注册表", () => {
  it("同 type 重复注册抛错", () => {
    const message = captureError(() => registerElementRenderer("text", textRenderer));
    expect(message).toContain("重复注册");
    expect(message).toContain("text");
  });

  it("未知 type 返回 undefined，交由 SceneRenderer 兜底", () => {
    expect(getElementRenderer("group")).toBeUndefined();
    expect(getElementRenderer("")).toBeUndefined();
  });

  it("listElementRenderers 按 type 字典序列出全部四个", () => {
    const types = listElementRenderers().map((entry) => entry.type);
    expect(types).toEqual(["image", "shape", "text", "video"]);
    // 取回的函数就是各文件导出的那个，没有被包装成第二份
    expect(getElementRenderer("text")).toBe(textRenderer);
  });

  it("规格与渲染器双向一致（X09 门禁的雏形）", () => {
    const specTypes = listElementSpecs()
      .map((spec) => spec.type)
      .sort();
    const rendererTypes = listElementRenderers()
      .map((entry) => entry.type)
      .sort();

    expect(rendererTypes).toEqual(specTypes);
    for (const type of specTypes) {
      expect(getElementRenderer(type)).toBeTypeOf("function");
    }
  });
});
