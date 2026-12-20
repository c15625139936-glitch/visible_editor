/**
 * X03 验收用例：四种元素规格齐全且与 schema 对齐。
 *
 * 本文件允许运行时 import @repo/schema（Element zod schema 用于 parse），
 * src 下的 spec 文件不允许——它们只 import type。
 *
 * 注册发生在 import "./elements" 时（模块顶层副作用），本文件不清空注册表：
 * Vitest 每个测试文件独立模块图，registry.test.ts 的 clear 不会串到这里。
 */
import { describe, expect, it } from "vitest";
import { Element } from "@repo/schema";
import { createElement } from "./factory";
import { getElementSpec, listElementSpecs } from "./registry";
import { imageSpec, shapeSpec, textSpec, videoSpec } from "./elements";

const allSpecs = [textSpec, imageSpec, videoSpec, shapeSpec] as const;

describe("元素规格注册（X03）", () => {
  it("四个 type 都能 getElementSpec 取到，且就是导出的常量", () => {
    expect(getElementSpec("text")).toBe(textSpec);
    expect(getElementSpec("image")).toBe(imageSpec);
    expect(getElementSpec("video")).toBe(videoSpec);
    expect(getElementSpec("shape")).toBe(shapeSpec);
  });

  it("listElementSpecs 返回 4 条且中文标签按 zh 拼音排序", () => {
    const listed = listElementSpecs();
    expect(listed).toHaveLength(4);
    // 拼音：视频 shì < 图片 tú < 文字 wén < 形状 xíng
    expect(listed.map((s) => s.label)).toEqual(["视频", "图片", "文字", "形状"]);
  });

  it("每个 createDefault()（补 id 后）都通过 schema 的 Element 校验", () => {
    for (const spec of allSpecs) {
      const result = Element.safeParse({
        ...spec.createDefault(),
        id: `default-${spec.type}`,
      });
      expect(
        result.success,
        `${spec.type} 默认实例未通过 schema：${JSON.stringify(result.error?.issues)}`,
      ).toBe(true);
    }
  });

  it("fields key 均为元素合法路径（编译期由 satisfies keyof 把关，此处快照断言）", () => {
    // 编译期约束在 elements/*.ts：fields 数组 satisfies
    // readonly (FieldSpec & { key: <Element>FieldKey })[]，造键即 tsc 报错。
    // 运行期断言 text 的 18 个键与 02 第 6 节草案逐字一致（含两层点分路径，
    // 以及 CHG-018 补上的 style.fontFamily——它紧跟 fontSize，顺序也对草案；
    // T49 在行为组补 hidden，紧跟 locked；E-03 在 style.letterSpacing 之后补
    // underline 与 autoHeight——分段 runs 不在这里，它有专用编辑器）。
    expect(textSpec.fields.map((f) => f.key)).toEqual([
      "transform.x",
      "transform.y",
      "transform.width",
      "transform.height",
      "transform.rotation",
      "opacity",
      "text",
      "style.fontSize",
      "style.fontFamily",
      "style.fontWeight",
      "style.color",
      "style.align",
      "style.lineHeight",
      "style.letterSpacing",
      "style.underline",
      "style.autoHeight",
      "locked",
      "hidden",
    ]);
    // 其余元素抽查：媒体与条件显示字段路径合法存在
    expect(imageSpec.fields.some((f) => f.key === "src")).toBe(true);
    expect(videoSpec.fields.some((f) => f.key === "poster")).toBe(true);
    expect(shapeSpec.fields.some((f) => f.key === "stroke.color" && f.when)).toBe(true);
  });

  it("注册表内不存在重复 type", () => {
    const types = listElementSpecs().map((s) => s.type);
    expect(new Set(types).size).toBe(types.length);
  });
});

describe("裁剪与等比缩放的能力位（T51/T52）", () => {
  it("图片声明 croppable + aspectLock：内容有固有构图，该锁比例、可裁剪", () => {
    const spec = getElementSpec("image");
    expect(spec?.capabilities.croppable).toBe(true);
    expect(spec?.capabilities.aspectLock).toBe(true);
  });

  it("文字/形状/视频不声明：没填就是没这个能力（不是 false，是缺省）", () => {
    for (const type of ["text", "shape", "video"]) {
      const spec = getElementSpec(type);
      expect(spec?.capabilities.croppable).toBeUndefined();
      expect(spec?.capabilities.aspectLock).toBeUndefined();
    }
  });
});

describe("裁剪窗口的四个数字字段只在裁过之后出现（T52）", () => {
  const cropKeys = ["crop.x", "crop.y", "crop.width", "crop.height"];

  it("四个键都在 spec 里（G1 叶子覆盖）", () => {
    const keys = imageSpec.fields.map((field) => field.key);
    for (const key of cropKeys) expect(keys).toContain(key);
  });

  it("没有 crop 时不显示：控件点不动就不该出现", () => {
    const plain = createElement("image", {}, { id: "i1" });
    for (const field of imageSpec.fields) {
      if (!cropKeys.includes(field.key)) continue;
      expect(field.when?.(plain) ?? true).toBe(false);
    }
  });

  it("有 crop 时显示", () => {
    const cropped = createElement(
      "image",
      { crop: { x: 0.1, y: 0.1, width: 0.5, height: 0.5 } },
      { id: "i2" },
    );
    for (const field of imageSpec.fields) {
      if (!cropKeys.includes(field.key)) continue;
      expect(field.when?.(cropped) ?? false).toBe(true);
    }
  });
});
