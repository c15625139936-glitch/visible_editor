/**
 * 属性面板用例（T20 验收 1–8）。
 *
 * 环境是 Node，没有 jsdom（仓库不引 DOM 实现）。两条应对：
 * - 分组、顺序、值、单位、提示：`renderToStaticMarkup` 够用，串里全都有；
 * - 回写：SSR 发不出事件。这里的做法是**把组件当普通函数调**——`Inspector` 与
 *   `FieldRow` 一个 hook 都没有（受控面板本来就不该有），直接调用就能拿到它返回的
 *   React 元素树，从树上取原语的 `onValueChange` 手动触发一次，数宿主收到几次。
 *   这是真跑了接线代码。原语自己带 `useState`（Color / Slider），所以遍历到函数
 *   组件时只读 props、不再往下调用。
 *
 * 期望值一律字面量。`GROUP_ORDER` 是从 panel-spec 取的——它本身就是被检查的合同。
 */
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement, ReactNode } from "react";
import { NumberInput, Select, Switch } from "@repo/ui";
import { createElement, getElementSpec, type FieldControl } from "@repo/element-spec";
import type { Element } from "@repo/schema";
import { GROUP_ORDER, buildPanelSpec } from "./panel-spec";
import type { PanelField, PanelSpec } from "./panel-spec";
import { Inspector } from "./Inspector";
import { FieldRow } from "./FieldRow";
import { resolveGroups, selectPatchValue, sliderRange, type PatchValue } from "./value";

const TYPES = ["video", "image", "text", "shape"] as const;
const CONTROLS: readonly FieldControl[] = [
  "asset",
  "color",
  "number",
  "select",
  "slider",
  "switch",
  "text",
  "textarea",
];

/* ------------------------------------------------------------------ *
 * fixtures：全部走 createElement，测试里不抄一份元素数据
 * ------------------------------------------------------------------ */

const VIDEO = createElement("video", {}, { id: "el-video" });
const IMAGE = createElement("image", {}, { id: "el-image" });
const TEXT = createElement("text", {}, { id: "el-text" });
/** 默认 rect 且无 stroke：radius 显示，stroke 两项隐藏 */
const SHAPE = createElement("shape", {}, { id: "el-shape" });
/** ellipse 且有 stroke：radius 隐藏，stroke 两项显示 */
const SHAPE_STROKED = createElement(
  "shape",
  { shape: "ellipse", stroke: { color: "#3f3f46", width: 3 } },
  { id: "el-shape-stroked" },
);
/** rect 且有 stroke：when 全部成立，12 条字段全出现 */
const SHAPE_FULL = createElement(
  "shape",
  { shape: "rect", stroke: { color: "#3f3f46", width: 3 } },
  { id: "el-shape-full" },
);

const ELEMENTS: Record<(typeof TYPES)[number], Element> = {
  video: VIDEO,
  image: IMAGE,
  text: TEXT,
  shape: SHAPE,
};

/* ------------------------------------------------------------------ *
 *  markup 读取助手
 * ------------------------------------------------------------------ */

function markupOf(element: Element, type: string): string {
  return renderToStaticMarkup(Inspector({ element, type, onPatch: () => undefined }));
}

/** 去掉内联样式：断言只看结构，改样式不该让用例红 */
function unstyle(markup: string): string {
  return markup.replace(/ style="[^"]*"/g, "");
}

function matchAll(markup: string, pattern: RegExp): string[] {
  const out: string[] = [];
  for (const m of markup.matchAll(pattern)) out.push(String(m[1]));
  return out;
}

function groupIdsOf(markup: string): string[] {
  return matchAll(markup, /data-group="([a-z]+)"/g);
}

function groupLabelsOf(markup: string): string[] {
  return matchAll(markup, /<h3 data-role="ui-inspector-group-label">([^<]+)<\/h3>/g);
}

/** 字段出现顺序：从 label 的 for 反推，顺带验了 htmlFor 的拼接口径 */
function fieldKeysOf(markup: string, elementId: string): string[] {
  const prefix = `${elementId}:`;
  const values = matchAll(markup, /<label for="([^"]+)"/g);
  for (const value of values) {
    expect(value.startsWith(prefix), `label 的 for 该是 ${prefix}<field.key>：${value}`).toBe(true);
  }
  return values.map((value) => value.slice(prefix.length));
}

function countOccurrences(markup: string, needle: string): number {
  return markup.split(needle).length - 1;
}

function controlCounts(markup: string): Record<FieldControl, number> {
  const out = {} as Record<FieldControl, number>;
  for (const control of CONTROLS) {
    out[control] = countOccurrences(
      markup,
      `data-role="ui-inspector-field" data-control="${control}"`,
    );
  }
  return out;
}

/** 按控件切开字段块，用来验"这个 control 用的是哪个原语" */
function blocksByControl(markup: string): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const chunk of unstyle(markup).split('data-role="ui-inspector-field"').slice(1)) {
    const control = /data-control="([a-z]+)"/.exec(chunk)?.[1];
    if (control === undefined) continue;
    const bucket = out[control] ?? [];
    bucket.push(chunk);
    out[control] = bucket;
  }
  return out;
}

function blockOf(markup: string, control: string, label: string): string {
  const blocks = blocksByControl(markup)[control] ?? [];
  const found = blocks.find((block) => block.includes(`>${label}<`));
  if (found === undefined) throw new Error(`${control} 里找不到 label 为 ${label} 的字段行`);
  return found;
}

/** 与 `CONTROL_BINDINGS` 反向对表：绑定表改名时这份期望会红，那正是想要的 */
const ROLE_BY_CONTROL: Record<FieldControl, string> = {
  number: "ui-number-input",
  slider: "ui-slider",
  text: "ui-input",
  textarea: "ui-textarea",
  color: "ui-color",
  select: "ui-select",
  switch: "ui-switch",
  asset: "ui-input",
};

/** 面板该出现的字段序：只由 GROUP_ORDER 与 spec 决定，与 Inspector 无关 */
function expectedKeys(type: string, element: Element): string[] {
  const spec = getElementSpec(type);
  if (spec === undefined) throw new Error(`规格未注册：${type}`);
  const keys: string[] = [];
  for (const group of GROUP_ORDER) {
    for (const field of spec.fields) {
      if (field.group !== group) continue;
      const when = field.when;
      if (when !== undefined && !when(element)) continue;
      keys.push(field.key);
    }
  }
  return keys;
}

function assertOrderedByGroupOrder(ids: readonly string[]): void {
  let cursor = -1;
  for (const id of ids) {
    const at = GROUP_ORDER.indexOf(id as (typeof GROUP_ORDER)[number]);
    expect(at, `${id} 不在 GROUP_ORDER 里`).toBeGreaterThan(-1);
    expect(at, `组序 ${ids.join(" → ")} 与 GROUP_ORDER 不一致`).toBeGreaterThan(cursor);
    cursor = at;
  }
}

/* ------------------------------------------------------------------ *
 *  直接调用组件，从元素树上取原语 props（组件无 hook，所以能这么跑）
 * ------------------------------------------------------------------ */

type Props = Record<string, unknown>;

function walkNodes(node: ReactNode, visit: (el: ReactElement<Props>) => void): void {
  if (Array.isArray(node)) {
    for (const child of node) walkNodes(child, visit);
    return;
  }
  if (typeof node !== "object" || node === null) return;
  const el = node as ReactElement<Props>;
  if (el.props === undefined) return;
  visit(el);
  // 函数组件只读 props 不调用：Color / Slider 自带 useState，在渲染器外调用会抛
  if (typeof el.type !== "function") walkNodes(el.props.children as ReactNode, visit);
}

function controlProps(node: ReactNode, component: unknown, id: string): Props {
  let found: Props | undefined;
  walkNodes(node, (el) => {
    if (found === undefined && el.type === component && el.props.id === id) found = el.props;
  });
  if (found === undefined) throw new Error(`树里没找到 id 为 ${id} 的控件`);
  return found;
}

function fieldRows(node: ReactNode): Props[] {
  const rows: Props[] = [];
  walkNodes(node, (el) => {
    if (el.type === FieldRow) rows.push(el.props);
  });
  return rows;
}

function patchSpy(): { calls: [string, PatchValue][]; onPatch: (key: string, value: PatchValue) => void } {
  const calls: [string, PatchValue][] = [];
  return {
    calls,
    onPatch: (key, value) => {
      calls.push([key, value]);
    },
  };
}

function panelField(type: string, key: string): PanelField {
  const panel = buildPanelSpec(type);
  if (panel === undefined) throw new Error(`面板未生成：${type}`);
  const found = panel.groups.flatMap((group) => [...group.fields]).find((field) => field.key === key);
  if (found === undefined) throw new Error(`面板里没有字段 ${key}`);
  return found;
}

/** 渲染一行：拿到元素树与 spy，再按 id 从树上找那个控件的回调 */
function oneRow(element: Element, type: string, key: string): {
  tree: ReactNode;
  id: string;
  spy: ReturnType<typeof patchSpy>;
} {
  const spy = patchSpy();
  const tree = FieldRow({
    elementId: element.id,
    field: panelField(type, key),
    element,
    onPatch: spy.onPatch,
  });
  return { tree, id: `${element.id}:${key}`, spy };
}

function edit(row: ReturnType<typeof oneRow>, raw: PatchValue, component: unknown, index?: number): void {
  const control = controlProps(row.tree, component, row.id);
  const onValueChange = control.onValueChange as (value: PatchValue, i?: number) => void;
  onValueChange(raw, index);
}

/* ------------------------------------------------------------------ *
 *  目录门禁用的源文件清单
 * ------------------------------------------------------------------ */

const HERE = new URL("./", import.meta.url);
const COMPONENT_NAMES = ["Inspector.tsx", "FieldRow.tsx"];
const DATA_NAMES = ["panel-spec.ts", "value.ts"];
const SOURCES = [...COMPONENT_NAMES, ...DATA_NAMES].map((name) => ({
  name,
  source: readFileSync(fileURLToPath(new URL(name, HERE)), "utf8"),
}));
const componentSources = SOURCES.filter((item) => COMPONENT_NAMES.includes(item.name));

describe("分组与顺序", () => {
  it("四种元素各渲染一次：组头是 GROUP_ORDER 的保序子集", () => {
    const expected: Record<(typeof TYPES)[number], string[]> = {
      video: ["layout", "appearance", "media", "behavior"],
      image: ["layout", "appearance", "media", "behavior"],
      text: ["layout", "content", "appearance", "behavior"],
      shape: ["layout", "content", "appearance", "behavior"],
    };
    for (const type of TYPES) {
      const markup = markupOf(ELEMENTS[type], type);
      const ids = groupIdsOf(markup);
      expect(ids, `${type} 的组序不对`).toEqual(expected[type]);
      assertOrderedByGroupOrder(ids);
      // 组头数量必须与分组一一对应：多出来的就是空组占位
      expect(groupLabelsOf(markup)).toHaveLength(ids.length);
    }
    // 手抄一份组名清单钉住口径：改名与换序都要过这里
    expect(groupLabelsOf(markupOf(TEXT, "text"))).toEqual([
      "位置与尺寸",
      "内容",
      "外观",
      "行为",
    ]);
    expect(countOccurrences(markupOf(VIDEO, "video"), "<h3")).toBe(4);
  });

  it("字段顺序严格跟 spec.fields（spec 一变面板就跟着变）", () => {
    for (const type of TYPES) {
      const element = type === "shape" ? SHAPE_STROKED : ELEMENTS[type];
      const keys = fieldKeysOf(markupOf(element, type), element.id);
      expect(keys, `${type} 的字段序不对`).toEqual(expectedKeys(type, element));
    }
    // 手抄锚点：text 没有 when，这份清单就是 GROUP_ORDER 重排后的 spec 顺序。
    // 它红不代表面板错，代表契约变了——得有人来确认一遍。
    expect(fieldKeysOf(markupOf(TEXT, "text"), "el-text")).toEqual([
      "transform.x",
      "transform.y",
      "transform.width",
      "transform.height",
      "transform.rotation",
      "text",
      "opacity",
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

    // 门禁：inspector 的源里不出现点分字段 key 字面量、不按元素种类分支
    for (const { name, source } of SOURCES) {
      expect(
        /["'][a-zA-Z]+\.[a-zA-Z]+["']/.test(source),
        `${name} 出现了字段 key 字面量：字段清单只有 spec 一个来源`,
      ).toBe(false);
      expect(/\btype\s*===/.test(source), `${name} 出现了按元素种类的相等比较`).toBe(false);
    }
    // 目录形状不点名（CHG-025）：两份数据文件必须在，组件层只要求"有 .tsx"。
    // 写死"只许两个组件"就是一条新白名单——加第三个组件会逼着改这里，与 panel-spec 的目录口径相左。
    const listing = readdirSync(HERE).filter(
      (name) => /\.(ts|tsx)$/.test(name) && !name.includes(".test."),
    );
    for (const name of DATA_NAMES) {
      expect(listing, `数据层少了 ${name}`).toContain(name);
    }
    expect(
      listing.filter((name) => name.endsWith(".tsx")).length,
      "组件层一个 .tsx 都没有",
    ).toBeGreaterThan(0);
  });
});

describe("when 过滤", () => {
  it("shape 的 radius 与 stroke 两项随条件出现或消失", () => {
    expect(fieldKeysOf(markupOf(SHAPE, "shape"), "el-shape")).toEqual([
      "transform.x",
      "transform.y",
      "transform.width",
      "transform.height",
      "transform.rotation",
      "shape",
      "opacity",
      "radius",
      "fillMode",
      "fill",
      "locked",
      "hidden",
    ]);
    expect(fieldKeysOf(markupOf(SHAPE_STROKED, "shape"), "el-shape-stroked")).toEqual([
      "transform.x",
      "transform.y",
      "transform.width",
      "transform.height",
      "transform.rotation",
      "shape",
      "opacity",
      "fillMode",
      "fill",
      "stroke.color",
      "stroke.width",
      "locked",
      "hidden",
    ]);
    // 被 when 藏起来的字段值仍留在数据里（30 号规则：when 只控显示，不清数据）
    expect(SHAPE_STROKED.radius).toBe(0);
    // 少的是字段不是组：appearance 仍在
    expect(groupIdsOf(markupOf(SHAPE_STROKED, "shape"))).toEqual([
      "layout",
      "content",
      "appearance",
      "behavior",
    ]);

    // when 抛异常必须往上跑，不许吞
    const broken: PanelField = {
      key: "transform.rotation",
      label: "旋转",
      control: "number",
      when: () => {
        throw new Error("spec 写错了");
      },
    };
    const panel: PanelSpec = {
      type: "shape",
      label: "形状",
      groups: [{ id: "layout", label: "位置与尺寸", fields: [broken] }],
    };
    expect(() => resolveGroups(panel, SHAPE)).toThrow(/spec 写错了/);

    // 同一条口径的第二处：slider 缺 min/max 也当场抛，不兜一对 0–1
    const naked: PanelField = { key: "radius", label: "圆角", control: "slider" };
    expect(() => sliderRange(naked)).toThrow(/缺 min\/max/);
    expect(sliderRange(panelField("shape", "radius"))).toEqual({ min: 0, max: 1, step: 0.01 });
  });

  it("整组字段都被过滤时不产组头", () => {
    const hidden: PanelField = {
      key: "transform.x",
      label: "水平位置",
      control: "slider",
      when: () => false,
    };
    const panel: PanelSpec = {
      type: "text",
      label: "文字",
      groups: [
        { id: "layout", label: "位置与尺寸", fields: [hidden] },
        {
          id: "content",
          label: "内容",
          fields: [{ key: "text", label: "文字内容", control: "textarea" }],
        },
        { id: "advanced", label: "高级", fields: [] },
      ],
    };
    const groups = resolveGroups(panel, TEXT);
    expect(groups.map((group) => group.id)).toEqual(["content"]);
    expect(groups[0]?.fields.map((field) => field.key)).toEqual(["text"]);

    // 反向：条件成立时同一条组要留下（否则"永远不渲染组头"也能过）
    const shown: PanelSpec = {
      type: "text",
      label: "文字",
      groups: [
        {
          id: "layout",
          label: "位置与尺寸",
          fields: [{ key: "transform.x", label: "水平位置", control: "slider" }],
        },
      ],
    };
    expect(resolveGroups(shown, TEXT).map((group) => group.id)).toEqual(["layout"]);

    // 接线门禁：组头只能来自 resolveGroups 的产物。
    // 这条为什么不在 DOM 上验：四种真实元素都不存在"整组被 when 过滤"的形态。
    const inspector = componentSources[0];
    if (inspector === undefined) throw new Error("找不到 Inspector.tsx");
    expect(inspector.source).toContain("resolveGroups(panel, element)");
    expect(inspector.source).toContain("groups.map");
    expect(inspector.source).not.toMatch(/GROUP_ORDER\.map/);
    expect(inspector.source).not.toMatch(/panel\.groups\.map/);
  });
});

describe("形状渐变（E-06a）", () => {
  const glyph = (fillMode: "solid" | "gradient") =>
    createElement(
      "shape",
      { shape: "rect", fillMode, gradient: { type: "linear", angle: 45, from: "#3B82F6", to: "#9333EA" } },
      { id: `el-shape-${fillMode}` },
    );

  it("纯色模式只露「填充色」，渐变四行全收起来", () => {
    const markup = markupOf(glyph("solid"), "shape");
    expect(markup).toContain("填充方式");
    expect(markup).toContain("填充色");
    expect(markup).not.toContain("渐变起点色");
    expect(markup).not.toContain("渐变角度");
  });

  it("渐变模式换成 from / to / 角度三行，纯色那一行收起", () => {
    const markup = markupOf(glyph("gradient"), "shape");
    expect(markup).toContain("渐变类型");
    expect(markup).toContain("渐变起点色");
    expect(markup).toContain("渐变终点色");
    expect(markup).toContain("渐变角度");
    expect(markup).not.toContain("填充色");
    // 角度是滑块，0–359 的范围由 schema 说了算，面板不能自己编一对数
    expect(markup).toContain('max="359"');
  });
});

describe("控件映射", () => {
  it("七种原语 + asset 降级各按 control 出现，asset 是只读 Input", () => {
    const expectedCounts: Record<(typeof TYPES)[number], Record<FieldControl, number>> = {
      // E-04 加了三个媒体控件：速率（slider）+ 素材起点/终点（number）
      video: { number: 5, slider: 5, text: 0, textarea: 0, color: 0, select: 1, switch: 4, asset: 2 },
      image: { number: 8, slider: 3, text: 0, textarea: 1, color: 1, select: 1, switch: 2, asset: 1 },
      text: { number: 6, slider: 3, text: 1, textarea: 1, color: 1, select: 2, switch: 4, asset: 0 },
      // E-06a：「填充方式」是第二个下拉；SHAPE_FULL 是纯色模式，渐变四行被 when 藏掉
      shape: { number: 4, slider: 4, text: 0, textarea: 0, color: 2, select: 2, switch: 2, asset: 0 },
    };
    const seen = new Set<FieldControl>();
    for (const type of TYPES) {
      // shape 用 rect + stroke 那份：when 全成立，八种 control 能露脸的都露脸
      const element = type === "shape" ? SHAPE_FULL : ELEMENTS[type];
      const markup = markupOf(element, type);
      const counts = controlCounts(markup);
      expect(counts, `${type} 的控件计数不对`).toEqual(expectedCounts[type]);
      const blocks = blocksByControl(markup);
      for (const control of CONTROLS) {
        if (counts[control] === 0) {
          expect(blocks[control], `${type} 不该出现 ${control} 字段块`).toBeUndefined();
          continue;
        }
        seen.add(control);
        for (const block of blocks[control] ?? []) {
          expect(
            block.includes(`data-role="${ROLE_BY_CONTROL[control]}"`),
            `${type} 的 ${control} 用的原语不对（期望 ${ROLE_BY_CONTROL[control]}）`,
          ).toBe(true);
        }
      }
    }
    expect([...seen].sort()).toEqual([...CONTROLS].sort());

    // asset 降级：placeholder 用 URL，禁用编辑入口
    const assets = blocksByControl(markupOf(VIDEO, "video"))["asset"] ?? [];
    expect(assets).toHaveLength(2);
    for (const asset of assets) {
      expect(asset).toContain('placeholder="URL"');
      expect(asset).toContain("disabled");
    }
    // 其余控件一律可编辑
    const textMarkup = markupOf(TEXT, "text");
    for (const control of CONTROLS) {
      if (control === "asset") continue;
      for (const block of blocksByControl(textMarkup)[control] ?? []) {
        expect(block, `${control} 控件不该被禁用`).not.toContain("disabled");
      }
    }

    // 单位贴在数字控件后面，不进 label；slider 的单位交给原语自己回显
    const sized = blockOf(textMarkup, "number", "字号");
    expect(sized).toContain('<span data-role="ui-inspector-unit" aria-hidden="true">px</span>');
    expect(sized).toContain('<label for="el-text:style.fontSize">字号</label>');
    for (const block of blocksByControl(textMarkup)["slider"] ?? []) {
      expect(block, "slider 的单位由原语回显，面板不再贴一份").not.toContain("ui-inspector-unit");
    }
    expect(/<label[^>]*>[^<]*(?:px|%)</.test(unstyle(textMarkup))).toBe(false);

    // 提示走 aria-describedby，指到同一行里的那个节点
    const alt = blockOf(markupOf(IMAGE, "image"), "textarea", "替代文本");
    expect(alt).toContain('aria-describedby="el-image:alt:hint"');
    expect(alt).toContain('<p id="el-image:alt:hint">');
    // 没有 hint 的字段不该凭空长出 describedby
    expect(blockOf(textMarkup, "switch", "锁定")).not.toContain("aria-describedby");
    expect(textMarkup).not.toContain("el-text:locked:hint");

    // 门禁：面板源文件零色值、零硬编尺寸（样式只指令牌）
    for (const { name, source } of SOURCES) {
      expect(/#[0-9a-fA-F]{3,8}\b/.test(source), `${name} 出现了色值字面量`).toBe(false);
      expect(/\d+px/.test(source), `${name} 出现了像素字面量`).toBe(false);
    }
    for (const { name, source } of componentSources) {
      expect(source, `${name} 的样式该走 @repo/ui 令牌`).toContain("var(--");
    }
  });
});

describe("回写", () => {
  it("改 NumberInput 触发一次，参数是 (field.key 原文, number)；Switch 传 boolean", () => {
    const width = oneRow(TEXT, "text", "transform.width");
    edit(width, 0.5, NumberInput);
    expect(width.spy.calls, "改一次宽度只该回写一次").toEqual([["transform.width", 0.5]]);

    // 清空：NumberInput 给 null，本层不夹成 0、不改字段名
    const cleared = oneRow(TEXT, "text", "transform.width");
    edit(cleared, null, NumberInput);
    expect(cleared.spy.calls).toEqual([["transform.width", null]]);

    // Switch 传 boolean
    const locked = oneRow(TEXT, "text", "locked");
    edit(locked, true, Switch);
    expect(locked.spy.calls).toEqual([["locked", true]]);

    // Select 候选值在 spec 里是数字：原语带回下标，按下标反查还原成 number（600 在下标 2）
    const weight = oneRow(TEXT, "text", "style.fontWeight");
    edit(weight, "600", Select, 2);
    expect(weight.spy.calls).toEqual([["style.fontWeight", 600]]);
    // 串值候选按下标取仍是串（center 在下标 1）
    const align = oneRow(TEXT, "text", "style.align");
    edit(align, "center", Select, 1);
    expect(align.spy.calls).toEqual([["style.align", "center"]]);
    // 下标越界（占位项 / 脏事件）不回写：不静默丢，也不凭空造值
    const ghost = oneRow(TEXT, "text", "style.align");
    edit(ghost, "sideways", Select, 99);
    expect(ghost.spy.calls).toEqual([]);
    expect(selectPatchValue(panelField("text", "style.align"), 99)).toBeUndefined();

    // Inspector 侧的接线：每行都拿到宿主那个 onPatch，中途没换一个
    const host = patchSpy();
    const rows = fieldRows(Inspector({ element: TEXT, type: "text", onPatch: host.onPatch }));
    expect(rows).toHaveLength(18);
    for (const props of rows) {
      expect(props.onPatch).toBe(host.onPatch);
      expect(props.element).toBe(TEXT);
      expect(props.elementId).toBe("el-text");
    }
    expect(rows.map((props) => (props.field as PanelField).key)[5]).toBe("text");
  });

  it("select 按下标反查：选 500 回写 number，候选串化撞车时按位置取对的那个", () => {
    // fontWeight 候选 [400,500,600,700]：500 在下标 1，事件带回的就是这个下标
    const weight = oneRow(TEXT, "text", "style.fontWeight");
    edit(weight, "500", Select, 1);
    expect(weight.spy.calls).toEqual([["style.fontWeight", 500]]);
    // 只看串值判不出类型（"500"），靠下标才能还原成 number——这正是本条要钉的
    expect(typeof weight.spy.calls[0]?.[1]).toBe("number");

    // 合成 spec：两条候选 String() 后都是 "400"，只有下标能把它们分开
    const colliding: PanelField = {
      key: "style.fontWeight",
      label: "字重",
      control: "select",
      options: [
        { label: "数字四百", value: 400 },
        { label: "串四百", value: "400" },
      ],
    };
    const spy = patchSpy();
    const tree = FieldRow({
      elementId: TEXT.id,
      field: colliding,
      element: TEXT,
      onPatch: spy.onPatch,
    });
    const change = controlProps(tree, Select, `${TEXT.id}:style.fontWeight`).onValueChange as (
      value: PatchValue,
      index: number,
    ) => void;
    // 选第二条（串 "400"，下标 1）：必须回写字符串，不能退成数字 400
    change("400", 1);
    expect(spy.calls).toEqual([["style.fontWeight", "400"]]);
    expect(typeof spy.calls[0]?.[1]).toBe("string");
    // 选第一条（数字 400，下标 0）：对称地回写 number
    change("400", 0);
    expect(spy.calls[1]).toEqual(["style.fontWeight", 400]);

    // 显示侧：现值不在候选里时受控 value 显示为空（TEXT.fontWeight=400 与只有串 "400" 的候选严格不等）
    const onlyString: PanelField = {
      key: "style.fontWeight",
      label: "字重",
      control: "select",
      options: [{ label: "串四百", value: "400" }],
    };
    const shown = controlProps(
      FieldRow({ elementId: TEXT.id, field: onlyString, element: TEXT, onPatch: () => undefined }),
      Select,
      `${TEXT.id}:style.fontWeight`,
    );
    expect(shown.value).toBe("");
  });
});

describe("受控", () => {
  it("element 换成另一个不同值的元素，DOM 跟着变", () => {
    // 同 id 才验得出"没有按 id 缓存"：缓存了就会给出上一版的值
    const before = createElement("text", { text: "第一版", opacity: 0.5 }, { id: "el-same" });
    const after = createElement("text", { text: "第二版", opacity: 0.25 }, { id: "el-same" });
    const m1 = unstyle(markupOf(before, "text"));
    const m2 = unstyle(markupOf(after, "text"));
    expect(m1).toContain(
      '<textarea data-role="ui-textarea" class="ui-textarea" id="el-same:text" maxLength="5000">第一版</textarea>',
    );
    expect(m2).toContain(
      '<textarea data-role="ui-textarea" class="ui-textarea" id="el-same:text" maxLength="5000">第二版</textarea>',
    );
    expect(m1).not.toBe(m2);
    expect(m1).toContain('id="el-same:opacity" min="0" max="1" step="0.01" aria-label="拖动调整" value="0.5"');
    expect(m2).toContain('id="el-same:opacity" min="0" max="1" step="0.01" aria-label="拖动调整" value="0.25"');
    // 同一份 element 渲染两次必然同一串 DOM
    expect(markupOf(after, "text")).toBe(markupOf(after, "text"));

    // 接线门禁：面板组件里一个 hook 都不许有（值一律现读 props）。
    // 这条为什么只能走源码：SSR 每次调用都是新实例，useState 缓存在静态串里看不出来。
    const hookPattern = /\buse(?:State|Reducer|Ref|Effect|Memo|Callback)\b/;
    for (const { name, source } of componentSources) {
      expect(hookPattern.test(source), `${name} 出现了 hook：本层不做值状态`).toBe(false);
    }
    // 门禁：不碰 store、不碰 @repo/data（撤销与落盘都是宿主的事）。
    // 只抓 import：panel-spec.ts 的 deferred 说明里本来就要提一句 @repo/data。
    for (const { name, source } of SOURCES) {
      expect(
        /from\s+["']@repo\/(data|editor-core)/.test(source),
        `${name} import 了 store 或 data：面板只吃 element 与 spec`,
      ).toBe(false);
    }
  });
});

describe("未注册类型", () => {
  it("type 传未注册值抛错，而不是渲染空面板", () => {
    const spy = patchSpy();
    expect(() => Inspector({ element: TEXT, type: "group", onPatch: spy.onPatch })).toThrow(
      /没有注册规格/,
    );
    expect(() => markupOf(TEXT, "shape2")).toThrow(/"shape2"/);
    expect(spy.calls).toEqual([]);
    // 反向：注册过的类型不抛，且真的画出东西来（不是抛习惯了连正常路径一起红）
    const markup = markupOf(SHAPE, "shape");
    expect(markup).toContain('data-role="ui-inspector"');
    expect(countOccurrences(markup, 'data-role="ui-inspector-field"')).toBe(12);
  });
});
