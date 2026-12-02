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
import { checkConsistency, collectLeafPaths } from "./consistency";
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

  it("G1 双向覆盖：spec 少一个与 spec 多一个都报，方向写进 detail", () => {
    const text = specOf("text");

    // 方向一：schema 有、spec 没声明
    replaceSpec(cloneSpec(text, (fields) => fields.filter((field) => field.key !== "text")));
    const missing = checkConsistency();
    expect(missing.ok).toBe(false);
    expect(missing.violations).toHaveLength(1);
    expect(missing.violations[0]?.code).toBe("G1");
    expect(missing.violations[0]?.element).toBe("text");
    expect(missing.violations[0]?.field).toBe("text");
    expect(missing.violations[0]?.detail).toContain("spec 少");

    // 方向二：spec 写了 schema 里没有的 key（key 在类型上是 string，编译期拦不住）
    replaceSpec(
      cloneSpec(text, (fields) => [
        ...fields,
        { key: "shadowOffset", label: "阴影偏移", control: "number", group: "appearance" },
      ]),
    );
    const surplus = checkConsistency();
    expect(surplus.violations).toHaveLength(1);
    expect(surplus.violations[0]?.code).toBe("G1");
    expect(surplus.violations[0]?.element).toBe("text");
    expect(surplus.violations[0]?.field).toBe("shadowOffset");
    expect(surplus.violations[0]?.detail).toContain("spec 多");
  });

  it("G1 是叶子级（CHG-018）：删掉 style.fontFamily 必命中", () => {
    const text = specOf("text");
    // 根段比对下这条不会被发现：`style` 还被子键命中着。只有一层以上的叶子集合能把它抢出来
    replaceSpec(
      cloneSpec(text, (fields) => fields.filter((field) => field.key !== "style.fontFamily")),
    );

    const report = checkConsistency();
    expect(report.violations).toHaveLength(1);
    const [violation] = report.violations;
    expect(violation?.code).toBe("G1");
    expect(violation?.element).toBe("text");
    expect(violation?.field).toBe("style.fontFamily");
    expect(violation?.detail).toContain("spec 少");
  });

  it("G1 fail-closed：展不开的形状抛错，不跳过；能展开的不预设层数", () => {
    // 这里的假节点照 zod v4 实例的公开形状写（def.type 判别 + shape / element / options），
    // 本包 node_modules 里没有 zod，所以下钻逻辑只能跟这个结构对话，不能再造一份 schema
    const stringLeaf = { def: { type: "string" } };
    const arrayMember = {
      def: { type: "object" },
      shape: { tags: { def: { type: "array" }, element: stringLeaf } },
    };
    expect(() => collectLeafPaths("probe", arrayMember)).toThrow(/形状 "array" 定不下叶子集合/);

    const recordMember = {
      def: { type: "object" },
      shape: { meta: { def: { type: "record" }, keyType: stringLeaf, valueType: stringLeaf } },
    };
    expect(() => collectLeafPaths("probe", recordMember)).toThrow(/形状 "record" 定不下叶子集合/);

    const mixedUnionMember = {
      def: { type: "object" },
      shape: {
        either: {
          def: { type: "union" },
          options: [stringLeaf, { def: { type: "object" }, shape: { a: stringLeaf } }],
        },
      },
    };
    expect(() => collectLeafPaths("probe", mixedUnionMember)).toThrow(/混合 union 值域不定/);

    // 正向控制：三层嵌套照展开，字面量 union 算叶子，根段落在 NON_PANEL_FIELDS 的整段不进比对
    const deepMember = {
      def: { type: "object" },
      shape: {
        timing: { def: { type: "object" }, shape: { start: { def: { type: "number" } } } },
        style: {
          def: { type: "object" },
          shape: {
            shadow: {
              def: { type: "object" },
              shape: { blur: { def: { type: "number" } } },
            },
            weight: {
              def: { type: "union" },
              options: [{ def: { type: "literal" }, value: 400 }, { def: { type: "literal" }, value: 700 }],
            },
          },
        },
      },
    };
    expect(collectLeafPaths("probe", deepMember)).toEqual(["style.shadow.blur", "style.weight"]);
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
