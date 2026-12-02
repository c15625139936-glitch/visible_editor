/**
 * 面板生成的用例（X08 验收 1–6）。
 *
 * 全部在 Node 里跑，不需要 DOM：这一层产的是数据。
 * "加一个 FieldSpec 面板就多一项"与"打乱顺序组序不变"两条走 clone 后的 spec
 * 调 panelSpecOf——注册表是模块级状态，且 clearElementSpecs 不在 element-spec 的
 * 公开出口里，塞进去的假类型撤不掉。
 */
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  type ElementSpec,
  type FieldControl,
  type FieldGroup,
  type FieldSpec,
  createElement,
  getFieldValue,
  getElementSpec,
  listElementSpecs,
  setFieldValue,
} from "@repo/element-spec";
import { CONTROL_BINDINGS, GROUP_ORDER, buildPanelSpec, panelSpecOf } from "./panel-spec";
import type { PanelField, PanelSpec } from "./panel-spec";

const KNOWN_TYPES = ["text", "image", "video", "shape"] as const;

/** 八种控件的字面量清单。与 element-spec 的 FieldControl 对表——漂移了这条会红。 */
const ALL_CONTROLS: readonly FieldControl[] = [
  "number",
  "slider",
  "text",
  "textarea",
  "color",
  "select",
  "switch",
  "asset",
];

function specOf(type: string): ElementSpec {
  const spec = getElementSpec(type);
  if (spec === undefined) throw new Error(`规格未注册：${type}`);
  return spec;
}

/** 两个助手只收 readonly：PanelSpec.groups / PanelGroup.fields 都是只读数组 */
function flatten(
  groups: readonly { readonly fields: readonly { readonly key: string }[] }[],
): string[] {
  return groups.flatMap((group) => group.fields.map((field) => field.key));
}

function groupIds(groups: readonly { readonly id: FieldGroup }[]): FieldGroup[] {
  return groups.map((group) => group.id);
}

function panelField(panel: PanelSpec, key: string): PanelField | undefined {
  for (const group of panel.groups) {
    for (const field of group.fields) {
      if (field.key === key) return field;
    }
  }
  return undefined;
}

describe("buildPanelSpec", () => {
  it("四个元素：groups 非空、无空组、字段零丢失", () => {
    for (const type of KNOWN_TYPES) {
      const panel = buildPanelSpec(type);
      expect(panel, `${type} 面板没生成`).toBeDefined();
      if (panel === undefined) continue;

      const spec = specOf(type);
      expect(groupIds(panel.groups)).toEqual(
        GROUP_ORDER.filter((id) => spec.fields.some((field) => field.group === id)),
      );
      for (const group of panel.groups) {
        expect(group.fields.length, `${type} 的 ${group.id} 组是空的，不该输出`).toBeGreaterThan(
          0,
        );
        expect(group.label, `${type} 的 ${group.id} 组没有标题`).not.toBe("");
      }
      // 零丢失：面板字段总数 === spec.fields 长度
      expect(flatten(panel.groups)).toHaveLength(spec.fields.length);
      expect(new Set(flatten(panel.groups)).size, `${type} 有重复 key`).toBe(
        spec.fields.length,
      );
    }
  });

  it("未注册类型返回 undefined：group 与任意字符串都一样", () => {
    expect(buildPanelSpec("group")).toBeUndefined();
    expect(buildPanelSpec("definitely-not-an-element")).toBeUndefined();
    expect(buildPanelSpec("")).toBeUndefined();
    // 已知类型必须给面板，别把 undefined 一路传下去
    expect(buildPanelSpec("text")).toBeDefined();
  });

  it("八种控件全绑定，且 spec 里实际出现的控件都有条目；deferred 的理由带任务号", () => {
    const keys = Object.keys(CONTROL_BINDINGS).sort();
    expect(keys).toEqual([...ALL_CONTROLS].sort());

    const used = new Set<FieldControl>();
    for (const spec of listElementSpecs()) {
      for (const field of spec.fields) {
        used.add(field.control);
        expect(CONTROL_BINDINGS[field.control], `${spec.type}.${field.key} 无绑定`).toBeDefined();
      }
    }
    // 四种元素的真实数据把八种控件都用上了（漏一种就说明用例没覆盖到）
    expect([...used].sort()).toEqual([...ALL_CONTROLS].sort());

    for (const control of ALL_CONTROLS) {
      const binding = CONTROL_BINDINGS[control];
      if (binding.kind === "deferred") {
        // 空串理由等于没写；后续任务号让"以后补"变成可追的东西而不是愿望
        expect(binding.reason.length, `${control} 的 deferred 理由不能是空串`).toBeGreaterThan(20);
        expect(binding.reason, `${control} 的 deferred 理由要写明后续任务号`).toMatch(/T\d{2}/);
      } else {
        expect(binding.primitive, `${control} 的原语名要用导出名`).toMatch(/^[A-Z][A-Za-z]+$/);
      }
    }
  });

  it("临时加一个 FieldSpec，面板就多一项且落在正确的组", () => {
    const text = specOf("text");
    const before = panelSpecOf(text);

    // text 原本没有 advanced 组：加一条字段后该组应当凭空出现
    expect(groupIds(before.groups)).not.toContain("advanced");

    const probe: FieldSpec = {
      key: "probeDepth",
      label: "探针深度",
      control: "number",
      group: "advanced",
      unit: "px",
      hint: "仅用于验证透传",
      constraints: { min: 0, max: 10, step: 1 },
      animatable: "opacity",
      // 一被调用就抛：面板造完没炸，就证明 X08 不替宿主求值 when
      when: () => {
        throw new Error("when 被 X08 求值了，显示时机是 T20 的事");
      },
      required: true,
    };
    const after = panelSpecOf({ ...text, fields: [...text.fields, probe] });

    expect(flatten(after.groups)).toEqual([...flatten(before.groups), "probeDepth"]);
    const advanced = after.groups.find((group) => group.id === "advanced");
    expect(advanced, "新字段没能让 advanced 组出现").toBeDefined();
    expect(groupIds(after.groups)).toEqual(
      GROUP_ORDER.filter((id) => after.groups.some((group) => group.id === id)),
    );
    // 透传不是复制改写：可选字段原样带过去，when 连引用都不换
    const built = advanced?.fields[0];
    expect(built?.label).toBe("探针深度");
    expect(built?.control).toBe("number");
    expect(built?.unit).toBe("px");
    expect(built?.hint).toBe("仅用于验证透传");
    expect(built?.constraints).toEqual({ min: 0, max: 10, step: 1 });
    expect(built?.animatable).toBe("opacity");
    expect(built?.required).toBe(true);
    expect(built?.when).toBe(probe.when);
    expect(built?.options).toBeUndefined();
    // 分组信息只存在于容器：条目里再留一份就是第二个真相源
    expect(built && "group" in built).toBe(false);
  });

  it("options 只对 select 上浮，其它控件即使 constraints 里带了也不给", () => {
    let checked = 0;
    for (const spec of listElementSpecs()) {
      const panel = panelSpecOf(spec);
      for (const field of spec.fields) {
        const built = panelField(panel, field.key);
        if (built === undefined) throw new Error(`${spec.type}.${field.key} 不在面板里`);
        const candidates = field.control === "select" ? field.constraints?.options : undefined;
        if (candidates !== undefined) {
          // 同一引用：面板不该持有第二份候选列表
          expect(built.options, `${spec.type}.${field.key} 的 options 不是原引用`).toBe(candidates);
          checked += 1;
        } else {
          expect(built.options, `${spec.type}.${field.key} 不该拿到 options`).toBeUndefined();
        }
      }
    }
    expect(checked, "四份 spec 里一个带 options 的 select 字段都没扫到，本用例是空转").toBeGreaterThan(
      0,
    );
  });

  it("组序由 GROUP_ORDER 定，组内序由 fields 声明序定", () => {
    // 下面的比对拿 GROUP_ORDER 当期望值，等于自我循环；这里把顺序钉成字面量，
    // 免得有人调了 GROUP_ORDER 的顺序却全仓绿灯（02 第 7 节的折叠区顺序是产品口径）
    expect([...GROUP_ORDER]).toEqual([
      "layout",
      "content",
      "appearance",
      "media",
      "behavior",
      "advanced",
    ]);

    const text = specOf("text");
    const baseline = panelSpecOf(text);

    const reversed = panelSpecOf({ ...text, fields: [...text.fields].reverse() });
    // 组间交错顺序全反，输出组序不变
    expect(groupIds(reversed.groups)).toEqual(groupIds(baseline.groups));
    // 但组内顺序跟着 fields 走——spec 作者调 fields 就能调面板
    for (const group of reversed.groups) {
      const original = baseline.groups.find((candidate) => candidate.id === group.id);
      expect(groupIdsOfFields(original), `${group.id} 组内顺序没跟着 fields 反转`).toEqual(
        [...groupIdsOfFields(group)].reverse(),
      );
    }

    // 按 key 排序是另一种交错方式，组序仍然只能来自 GROUP_ORDER
    const byKey = panelSpecOf({
      ...text,
      fields: [...text.fields].sort((a, b) => a.key.localeCompare(b.key)),
    });
    expect(groupIds(byKey.groups)).toEqual(groupIds(baseline.groups));
  });

  it("面板 key 直接交给 X04 读写，非法 key 仍然 throw", () => {
    for (const type of KNOWN_TYPES) {
      const panel = buildPanelSpec(type);
      if (panel === undefined) throw new Error(`${type} 面板没生成`);
      const element = createElement(type, undefined, { id: `el-${type}` });

      for (const key of flatten(panel.groups)) {
        // 面板给的 key 必须是 X04 认的：不认就是两处 key 来源对不上
        expect(
          () => setFieldValue(element, key, getFieldValue(element, key)),
          `${type}.${key} 写回被 X04 拒绝`,
        ).not.toThrow();
      }

      // 面板里没有的名字，X04 依旧拒绝——这里没有第二套合法 key 集
      expect(() => setFieldValue(element, "probeDepth", 1)).toThrow(/非法字段路径/);
    }
  });
});

function groupIdsOfFields(
  group: { readonly fields: readonly { readonly key: string }[] } | undefined,
): string[] {
  return group?.fields.map((field) => field.key) ?? [];
}

describe("inspector 目录的边界", () => {
  it("数据层零 React；目录里有组件；全目录不按元素种类分支", () => {
    const here = new URL("./", import.meta.url);
    const files = readdirSync(here);
    // 口径按目录不按文件名（CHG-025）：不枚举"只许哪几个 .tsx"，
    // 否则加一个组件就红、然后有人改白名单——白名单迟早变成常驻维护项。
    const sources = files
      .filter((name) => /\.(ts|tsx)$/.test(name) && !name.includes(".test."))
      .sort();
    // ② 组件层只断言"目录里确有 .tsx"，不点名具体文件
    const components = sources.filter((name) => name.endsWith(".tsx"));
    expect(components.length, "inspector/ 目录里一个组件（.tsx）都没有").toBeGreaterThan(0);

    // ① 数据层（纯函数那一半）不许 import React：点名是因为它们按定义就是无 UI 的那两个文件
    for (const name of ["panel-spec.ts", "value.ts"]) {
      const source = readFileSync(fileURLToPath(new URL(name, here)), "utf8");
      expect(
        /from "(react|react-dom)"/.test(source),
        `${name} 里 import 了 React：inspector 的数据层必须能在 Node 里跑`,
      ).toBe(false);
    }

    // ③ 目录里每一份非测试源都不得按元素种类分支（新加的组件自动被罩进来）
    expect(sources.length, "inspector/ 一个源文件都没扫到，本条是空转").toBeGreaterThan(0);
    for (const name of sources) {
      const source = readFileSync(fileURLToPath(new URL(name, here)), "utf8");
      // 按元素种类分支 = 面板硬编码，X08 明令禁止（验收 6：grep 不到类型的相等比较）
      expect(
        /\btype\s*===/.test(source),
        `${name} 里出现按元素种类的相等比较：面板字段只能由 spec 生成`,
      ).toBe(false);
    }
  });
});

describe("CONTROL_BINDINGS 与 @repo/ui 导出面对表", () => {
  /**
   * X08 一度挂着 `PENDING_PRIMITIVES = ["Color", "Slider"]`：带引信的缺口登记。
   * T08-fix2 把两个原语补齐后它已引爆，数组删空，不再留"永久空名单"：
   * 留着数组就是留着一条随时可以往里塞名字的口子，与"没映射就跳过字段"同病。
   * 今后再要登记缺口，得先有 CHG 条目再说辞，而不是改一行常量。
   */
  it("绑定表声明的原语全部已由 @repo/ui 导出，反向也无多余导出", async () => {
    const ui = await import("@repo/ui");
    const exported = Object.keys(ui)
      .filter((name) => /^[A-Z]/.test(name))
      .sort();

    const declared = primitiveBindings();
    expect(declared).not.toHaveLength(0);

    // 正向：绑定表里写着的名字必须真在导出面上（改名不会编译报错，靠这条兜）
    const missing = declared.filter((name) => !exported.includes(name)).sort();
    expect(missing, `绑定表引用了 @repo/ui 没导出的原语：${missing.join(", ")}`).toEqual([]);

    // 反向：已导出的原语没人绑定，说明面板用不到它，或绑定表漏了一行
    const unbound = exported.filter((name) => !declared.includes(name));
    expect(unbound, `@repo/ui 导出但绑定表未使用的原语：${unbound.join(", ")}`).toEqual([]);
  });
});

/** 绑定表里所有 `kind: "primitive"` 的原语名，去重排序。 */
function primitiveBindings(): string[] {
  const names: string[] = [];
  for (const binding of Object.values(CONTROL_BINDINGS)) {
    if (binding.kind === "primitive") names.push(binding.primitive);
  }
  return [...new Set(names)].sort();
}
