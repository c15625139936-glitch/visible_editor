/**
 * registry 的契约用例（对应 05 里 X02 的验收："单测绿；故意写错 animatable 时 tsc 报错"）。
 * animatable 的编译期约束由 TypeScript 承担，本文件只测注册表运行时行为。
 *
 * specs 是模块级 Map，用 beforeEach 调 clearElementSpecs()（@internal）隔离用例，
 * 不再依赖 vi.resetModules + 动态 import。
 */
import { beforeEach, describe, expect, it } from "vitest";
import type { Element } from "@repo/schema";
import type { ElementSpec } from "./types";
import {
  clearElementSpecs,
  defineElementSpec,
  getElementSpec,
  listElementSpecs,
} from "./registry";

function makeSpec(type: Element["type"], label: string = type): ElementSpec {
  return {
    type,
    label,
    defaultSize: { width: 0.5, height: 0.5 },
    capabilities: {
      resizable: true,
      rotatable: true,
      textEditable: false,
      timingEditable: true,
      nestable: false,
    },
    fields: [],
    // 默认实例内容不在本组用例关心范围内（X03 会补完整），用 never 作为底部类型满足契约。
    createDefault: () => ({} as never),
  };
}

describe("element-spec registry", () => {
  beforeEach(() => {
    clearElementSpecs();
  });

  it("defineElementSpec 同 type 重复注册时抛错", () => {
    defineElementSpec(makeSpec("text"));
    expect(() => defineElementSpec(makeSpec("text"))).toThrow(/重复注册/);
  });

  it("getElementSpec 未注册的 type 返回 undefined", () => {
    expect(getElementSpec("text")).toBeUndefined();
    expect(getElementSpec("no-such-type")).toBeUndefined();
  });

  it("注册后能按 type 取回同一份 spec 对象", () => {
    const shape = makeSpec("shape", "形状");
    const image = makeSpec("image", "图片");
    defineElementSpec(shape);
    defineElementSpec(image);
    expect(getElementSpec("shape")).toBe(shape);
    expect(getElementSpec("image")).toBe(image);
    // listElementSpecs 以 label 的 zh 拼音排序；不靠默认 locale，只断言集合与长度。
    const listed = listElementSpecs().map((s) => s.type);
    expect(listed).toHaveLength(2);
    expect(new Set(listed)).toEqual(new Set(["shape", "image"]));
  });

  it("clearElementSpecs 后 listElementSpecs 返回空数组", () => {
    defineElementSpec(makeSpec("text"));
    defineElementSpec(makeSpec("shape"));
    clearElementSpecs();
    expect(listElementSpecs()).toEqual([]);
  });
});
