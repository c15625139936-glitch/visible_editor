/**
 * 一致性门禁用例（X09 验收）。
 *
 * 反例一律在 clone 出来的 spec 上动手，临时替换注册表里的那一份，
 * 跑完立刻用原始 spec 复原——注册表是模块级状态，脏了会串到别的用例。
 */
import { afterEach, describe, expect, it } from "vitest";
import type { AnimatableProperty } from "@repo/schema";
// 顶层 import 触发四种规格的注册（与消费方走 index.ts 是同一条链路）；
// 不 import 它，本文件只碰到 registry，注册表就是空的。
import "./elements";
import { checkConsistency } from "./consistency";
import { clearElementSpecs, defineElementSpec, listElementSpecs } from "./registry";
import type { ElementSpec, FieldSpec } from "./types";

/** 进入本文件时注册表里应当已有四种规格（index.ts 的顶层 import 触发注册） */
const originals = listElementSpecs();

afterEach(() => {
  clearElementSpecs();
  for (const spec of originals) defineElementSpec(spec);
});

function cloneField(field: FieldSpec): FieldSpec {
  const constraints =
    field.constraints === undefined
      ? undefined
      : field.constraints.options === undefined
        ? { ...field.constraints }
        : { ...field.constraints, options: field.constraints.options.map((option) => ({ ...option })) };
  return constraints === undefined ? { ...field } : { ...field, constraints };
}

function cloneSpec(spec: ElementSpec, patchFields?: (fields: FieldSpec[]) => FieldSpec[]): ElementSpec {
  const fields = spec.fields.map((field) => cloneField(field));
  return { ...spec, fields: patchFields === undefined ? fields : patchFields(fields) };
}

/** 用 clone 顶掉注册表里同 type 的那份，其余三种保持原样（四元素齐全这条不能被反例破坏） */
function replaceSpec(spec: ElementSpec): void {
  clearElementSpecs();
  for (const original of originals) {
    if (original.type !== spec.type) defineElementSpec(original);
  }
  defineElementSpec(spec);
}

function specOf(type: string): ElementSpec {
  const spec = originals.find((candidate) => candidate.type === type);
  if (spec === undefined) throw new Error(`规格未注册：${type}`);
  return spec;
}

describe("checkConsistency", () => {
  it("现状：ok=true 且没有任何 violations", () => {
    const report = checkConsistency();
    expect(report.violations).toEqual([]);
    expect(report.ok).toBe(true);
  });

  it("G1 反例：删掉一个 field 就报缺失", () => {
    const text = specOf("text");
    replaceSpec(
      cloneSpec(text, (fields) => fields.filter((field) => field.key !== "text")),
    );

    const report = checkConsistency();
    expect(report.ok).toBe(false);
    expect(report.violations).toHaveLength(1);
    const [violation] = report.violations;
    expect(violation?.code).toBe("G1");
    expect(violation?.element).toBe("text");
    expect(violation?.field).toBe("text");
  });

  it("G1 反例：spec 多写一个 schema 里没有的 field 也要报", () => {
    const text = specOf("text");
    replaceSpec(
      cloneSpec(text, (fields) => [
        ...fields,
        // key 在类型上是 string，所以这一条编译期拦不住，正是 G1 反向要抓的
        { key: "shadowOffset", label: "阴影偏移", control: "number", group: "appearance" },
      ]),
    );

    const report = checkConsistency();
    expect(report.violations).toHaveLength(1);
    const [violation] = report.violations;
    expect(violation?.code).toBe("G1");
    expect(violation?.element).toBe("text");
    expect(violation?.field).toBe("shadowOffset");
    expect(violation?.detail).toContain("spec 多");
  });

  it("G1 附带：元素种类不齐（少注册一种）要报，且不影响其余三种的比对", () => {
    clearElementSpecs();
    for (const original of originals) {
      if (original.type !== "shape") defineElementSpec(original);
    }

    const report = checkConsistency();
    expect(report.ok).toBe(false);
    const global = report.violations.find((violation) => violation.element === undefined);
    expect(global?.code).toBe("G1");
    expect(global?.detail).toContain("缺:shape");
    // 剩下三种本身是干净的，不该因为少了一种就被连带报错
    expect(report.violations.filter((violation) => violation.element !== undefined)).toEqual([]);
  });

  it("G2 反例：options 少一项就报值集不等", () => {
    const image = specOf("image");
    replaceSpec(
      cloneSpec(image, (fields) =>
        fields.map((field) => {
          if (field.key !== "fit" || field.constraints?.options === undefined) return field;
          const options = field.constraints.options.filter((option) => option.value !== "fill");
          return { ...field, constraints: { ...field.constraints, options } };
        }),
      ),
    );

    const report = checkConsistency();
    expect(report.ok).toBe(false);
    expect(report.violations).toHaveLength(1);
    const [violation] = report.violations;
    expect(violation?.code).toBe("G2");
    expect(violation?.element).toBe("image");
    expect(violation?.field).toBe("fit");
    expect(violation?.detail).toContain("fill");
  });

  it("G3 反例：animatable 填非法属性名", () => {
    const text = specOf("text");
    // 反例要塞进 FieldSpec 类型不允许的值（编译期挡住的那些），
    // 这里经 unknown 过渡，被验证的正是运行期门禁而不是 tsc
    const bogus = "fontSize" as unknown as AnimatableProperty;
    replaceSpec(
      cloneSpec(text, (fields) =>
        fields.map((field) => (field.key === "style.fontSize" ? { ...field, animatable: bogus } : field)),
      ),
    );

    const report = checkConsistency();
    expect(report.ok).toBe(false);
    expect(report.violations).toHaveLength(1);
    const [violation] = report.violations;
    expect(violation?.code).toBe("G3");
    expect(violation?.element).toBe("text");
    expect(violation?.field).toBe("style.fontSize");
    expect(violation?.detail).toContain("AnimatableProperty");
  });

  it("G3：animatable 填 scale 也要报（CHG-007 不分配给任何 field）", () => {
    const shape = specOf("shape");
    replaceSpec(
      cloneSpec(shape, (fields) =>
        fields.map((field) =>
          field.key === "radius" ? { ...field, animatable: "scale" satisfies AnimatableProperty } : field,
        ),
      ),
    );

    const report = checkConsistency();
    const violations = report.violations.filter((violation) => violation.code === "G3");
    expect(violations).toHaveLength(1);
    expect(violations[0]?.field).toBe("radius");
    expect(violations[0]?.detail).toContain("scale");
  });

  it("G1 附带：nestable 写 true 要报（CHG-012）", () => {
    const video = specOf("video");
    replaceSpec({ ...cloneSpec(video), capabilities: { ...video.capabilities, nestable: true } });

    const report = checkConsistency();
    expect(report.violations.some((violation) => violation.code === "G1" && violation.element === "video")).toBe(
      true,
    );
    expect(report.violations.find((violation) => violation.element === "video")?.detail).toContain("nestable");
  });

  it("G1 附带：createDefault 的默认值不合 schema 要报，并带上问题路径", () => {
    const image = specOf("image");
    replaceSpec({
      ...cloneSpec(image),
      // src 在类型上是 string，但不是合法 URL——只能由运行期门禁接住
      createDefault: () => ({ ...image.createDefault(), src: "not-a-url" }),
    });

    const report = checkConsistency();
    const violation = report.violations.find(
      (candidate) => candidate.element === "image" && candidate.detail.includes("createDefault"),
    );
    expect(violation).toBeDefined();
    expect(violation?.detail).toContain("src");
  });

  it("violations 的 detail 一律能定位到元素与字段", () => {
    const text = specOf("text");
    replaceSpec(
      cloneSpec(text, (fields) =>
        fields
          .filter((field) => field.key !== "text")
          .map((field) =>
            field.key === "style.align" && field.constraints?.options !== undefined
              ? {
                  ...field,
                  constraints: {
                    ...field.constraints,
                    options: field.constraints.options.filter((option) => option.value !== "right"),
                  },
                }
              : field,
          ),
      ),
    );

    const report = checkConsistency();
    expect(report.violations.map((violation) => violation.code).sort()).toEqual(["G1", "G2"]);
    for (const violation of report.violations) {
      expect(violation.element).toBe("text");
      expect(typeof violation.field).toBe("string");
      expect(violation.detail.startsWith(`text.${violation.field}`)).toBe(true);
    }
  });
});
