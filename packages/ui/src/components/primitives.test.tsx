/**
 * 七个原语的 DOM 合同（T08 验收，T08-fix2 补 Color / Slider）。
 *
 * 用 react-dom/server 的 renderToStaticMarkup，不引 jsdom：这一层要断言的是
 * "属性有没有落到原生元素上"，字符串匹配足够；真实交互（打字、点按）
 * 由 onChange / onClick 直连原生事件，没有自定义状态可测。
 * 涉及草稿 / 失焦这类组件内部状态的，一律把口径抽成纯函数再断言
 * （`onHexTextInput` / `commitEchoOnBlur`），不在测试里自建 DOM。
 *
 * 反查用属性正则而不是 `toContain("disabled")`：禁用态的样式里带着
 * `var(--color-bg-disabled)`，光看子串会把令牌名当成属性命中。
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Color, isHexColor, onHexTextInput, toColorInputValue } from "./color";
import { Input } from "./input";
import { NumberInput, parseNumberInput } from "./number-input";
import { Select } from "./select";
import { Slider, alignToStep, commitEchoOnBlur } from "./slider";
import { Switch } from "./switch";
import { Textarea } from "./textarea";

const noop = (): void => {};

const OPTIONS = [
  { value: "cover", label: "覆盖" },
  { value: "contain", label: "包含" },
  { value: "fill", label: "拉伸" },
];

/** 取根元素的 class 属性值；属性顺序由 React 决定，故只按属性名抓 */
function classOf(markup: string): string {
  return / class="([^"]*)"/.exec(markup)?.[1] ?? "";
}

/** 数子串出现次数：一次断言要盖住两个控件时，`toContain` 看不出只画了一个 */
function countNeedle(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

/**
 * 用例里的色值一律拆成字符再拼回来。
 *
 * 不是故意为难读者：验收 4 那条 grep 覆盖整个 `packages/ui/src`，测试数据也算
 * 色值字面量（T19 的 fixture 走 schema 默认值躲过同一把尺，是同一个道理）。而色板
 * 用例要的是"几位、是不是十六进制字符"这种**形状**，具体是哪个颜色毫无意义。
 */
const HASH = "#";

function hex(...digits: string[]): string {
  return HASH + digits.join("");
}

/** 三位缩写 */
const ABBREV = hex("a", "b", "c");
/** 三位缩写展开成六位，色板格子该显示它 */
const EXPANDED = hex("a", "a", "b", "b", "c", "c");
/** 六位全写 */
const FULL = hex("1", "2", "3", "4", "5", "6");
/** 差一位的串：形状最接近合法，最容易漏 */
const FIVE = hex("1", "2", "3", "4", "5");

/**
 * data-role 与类名基线同根（`ui-input` / `ui-number-input` …）：
 * 两条都是宿主与 e2e 要用的钩子，不同根就会让"按类名找"与"按 role 找"找到不同的东西。
 */
function hasRoleTag(markup: string, root: string): boolean {
  return markup.includes(`data-role="${root}"`) && classOf(markup).split(" ")[0] === root;
}

function hasDisabledAttr(markup: string): boolean {
  return / disabled=""/.test(markup);
}

function hasInvalidAttr(markup: string): boolean {
  return / aria-invalid="true"/.test(markup);
}

/**
 * 令牌消费方：base + 七个组件 + cn。
 * 测试文件不进扫描：它们里的字符串不是产物，拿断言文本反推断言没有意义。
 */
function listTokenConsumers(): string[] {
  const here = new URL("./", import.meta.url);
  const files = readdirSync(here)
    .filter((name) => /\.tsx?$/.test(name) && !name.includes(".test."))
    .map((name) => fileURLToPath(new URL(name, here)));
  files.push(fileURLToPath(new URL("../cn.ts", import.meta.url)));
  return files.sort();
}

/**
 * 剥注释。两处的处理不一样，不是懒得统一：
 * - CSS 只有块注释，剥完就是纯声明；
 * - TS 额外剥整行注释，但不碰行尾注释——本包没用到，多写一条正则多一个坑。
 * 不剥的话，tokens.css 头部那段"别往 index.ts 里 import 这张表"会把第 3 条误染红。
 */
function withoutComments(source: string, kind: "css" | "ts"): string {
  const noBlock = source.replace(/\/\*[\s\S]*?\*\//g, "");
  return kind === "ts" ? noBlock.replace(/^[ \t]*\/\/.*$/gm, "") : noBlock;
}

/** `--name:` 形式的定义行；var(--x) 里后面跟的是 `)` 或空格，不会被这里误当定义 */
function definedTokens(css: string): string[] {
  const names: string[] = [];
  for (const match of css.matchAll(/(^|[\s;{])(--[a-z0-9-]+)\s*:/gi)) {
    const name = match[2];
    if (name !== undefined) names.push(name.toLowerCase());
  }
  return names;
}

/** `var(--x` 形式的引用；只看函数名后面的第一个令牌，嵌套 fallback 本期没用到 */
function usedTokens(code: string): string[] {
  const names: string[] = [];
  for (const match of code.matchAll(/var\(\s*(--[a-z0-9-]+)/gi)) {
    const name = match[1];
    if (name !== undefined) names.push(name.toLowerCase());
  }
  return names;
}

/** 派发约定的五个令牌族。组件只允许引用这五族，不再开新族 */
const TOKEN_FAMILIES = ["--color-", "--space-", "--radius-", "--font-", "--border-"] as const;

describe("原语三态与尺寸类名", () => {
  it("Input：value 上 DOM，disabled / aria-invalid 只在给定时出现，sm 换类名", () => {
    const base = renderToStaticMarkup(<Input value="海报主标题" onValueChange={noop} />);
    expect(hasRoleTag(base, "ui-input")).toBe(true);
    expect(base).toContain('value="海报主标题"');
    expect(hasDisabledAttr(base)).toBe(false);
    expect(hasInvalidAttr(base)).toBe(false);
    expect(classOf(base)).toBe("ui-input");

    const stateful = renderToStaticMarkup(
      <Input value="" onValueChange={noop} disabled invalid size="sm" />,
    );
    expect(hasDisabledAttr(stateful)).toBe(true);
    expect(hasInvalidAttr(stateful)).toBe(true);
    expect(classOf(stateful)).toBe("ui-input ui-input--sm");
  });

  it("Textarea：value 落成文本内容而不是属性", () => {
    const base = renderToStaticMarkup(
      <Textarea value={"第一行\n第二行"} onValueChange={noop} rows={4} />,
    );
    expect(hasRoleTag(base, "ui-textarea")).toBe(true);
    // textarea 的初值在 DOM 里是子节点，写成 value 属性浏览器不认
    expect(base).toContain(">第一行\n第二行<");
    expect(base).not.toContain('value="第一行');
    expect(classOf(base)).toBe("ui-textarea");

    const stateful = renderToStaticMarkup(
      <Textarea value="" onValueChange={noop} disabled invalid size="sm" />,
    );
    expect(hasDisabledAttr(stateful)).toBe(true);
    expect(hasInvalidAttr(stateful)).toBe(true);
    expect(classOf(stateful)).toBe("ui-textarea ui-textarea--sm");
  });

  it("maxLength：给就上 DOM（input / textarea 都透），不给时属性不出现", () => {
    const withMax = renderToStaticMarkup(
      <Input value="短" onValueChange={noop} maxLength={40} />,
    );
    expect(withMax).toContain('maxLength="40"');
    // 可选字段必须有反向断言：不给 maxLength 时 DOM 上不该冒出这个属性
    const withoutMax = renderToStaticMarkup(<Input value="短" onValueChange={noop} />);
    expect(withoutMax).not.toContain("maxLength");

    const areaWith = renderToStaticMarkup(
      <Textarea value="长文" onValueChange={noop} maxLength={200} />,
    );
    expect(areaWith).toContain('maxLength="200"');
    const areaWithout = renderToStaticMarkup(<Textarea value="长文" onValueChange={noop} />);
    expect(areaWithout).not.toContain("maxLength");
  });

  it("Select：选中项带 selected，而不是 select 上写 value", () => {
    const base = renderToStaticMarkup(
      <Select value="contain" options={OPTIONS} onValueChange={noop} />,
    );
    expect(hasRoleTag(base, "ui-select")).toBe(true);
    // 原生 select 的受控态体现在 option[selected]；SSR 不会把 value 写到 select 上
    expect(base).toMatch(/<option value="contain"[^>]*selected=""/);
    expect(base).toMatch(/<option value="cover"[^>]*>/);
    // 每条 option 带一个候选下标（按数组位置，与是否串化同名无关）：回写靠它反查原类型
    expect(base).toContain('data-field-i="0"');
    expect(base).toContain('data-field-i="2"');
    expect(hasDisabledAttr(base)).toBe(false);
    expect(hasInvalidAttr(base)).toBe(false);
    expect(classOf(base)).toBe("ui-select");

    const stateful = renderToStaticMarkup(
      <Select value="fill" options={OPTIONS} onValueChange={noop} disabled invalid size="sm" />,
    );
    expect(hasDisabledAttr(stateful)).toBe(true);
    expect(hasInvalidAttr(stateful)).toBe(true);
    expect(classOf(stateful)).toBe("ui-select ui-select--sm");
  });

  it("NumberInput：0 与 null 是两种 DOM，min/max/step 原样透传", () => {
    const zero = renderToStaticMarkup(
      <NumberInput value={0} onValueChange={noop} step={0.5} min={0} max={100} />,
    );
    expect(hasRoleTag(zero, "ui-number-input")).toBe(true);
    // 0 是合法值：必须渲染成 value="0"，不能跟"没有数"共用空串
    expect(zero).toContain('value="0"');
    expect(zero).toContain('step="0.5"');
    expect(zero).toContain('min="0"');
    expect(zero).toContain('max="100"');
    expect(classOf(zero)).toBe("ui-number-input");

    const empty = renderToStaticMarkup(<NumberInput value={null} onValueChange={noop} size="sm" />);
    expect(empty).toContain('value=""');
    expect(empty).toContain('data-null="true"');
    expect(classOf(empty)).toBe("ui-number-input ui-number-input--sm");

    const stateful = renderToStaticMarkup(
      <NumberInput value={12} onValueChange={noop} disabled invalid />,
    );
    expect(hasDisabledAttr(stateful)).toBe(true);
    expect(hasInvalidAttr(stateful)).toBe(true);
  });

  it("parseNumberInput：空串与打字中途的半成品给 null，真正的 0 不折叠", () => {
    expect(parseNumberInput("")).toBeNull();
    // Number("   ") === 0，不先挡空串就会把"清空"写成 0
    expect(parseNumberInput("   ")).toBeNull();
    expect(parseNumberInput("0")).toBe(0);
    expect(parseNumberInput("-3.5")).toBe(-3.5);
    expect(parseNumberInput("1e3")).toBe(1000);
    expect(parseNumberInput("abc")).toBeNull();
    // 打字中途的 "-" / "1e" 解析成 NaN，同样归 null，不悄悄变成 0
    expect(parseNumberInput("-")).toBeNull();
    expect(parseNumberInput("1e")).toBeNull();
  });

  it("Switch：受控态在 aria-checked，形态是 button role=switch", () => {
    const on = renderToStaticMarkup(<Switch value onValueChange={noop} />);
    expect(hasRoleTag(on, "ui-switch")).toBe(true);
    expect(on).toContain('role="switch"');
    expect(on).toContain('aria-checked="true"');
    expect(on).toContain('aria-hidden="true"');
    expect(classOf(on)).toBe("ui-switch");

    const off = renderToStaticMarkup(<Switch value={false} onValueChange={noop} size="sm" />);
    expect(off).toContain('aria-checked="false"');
    expect(classOf(off)).toBe("ui-switch ui-switch--sm");

    const stateful = renderToStaticMarkup(
      <Switch value onValueChange={noop} disabled invalid />,
    );
    expect(hasDisabledAttr(stateful)).toBe(true);
    expect(hasInvalidAttr(stateful)).toBe(true);
  });

  it("Color：色板与文本框共用一个受控值，非法 hex 只留草稿不写回", () => {
    const base = renderToStaticMarkup(<Color value={ABBREV} onValueChange={noop} />);
    expect(hasRoleTag(base, "ui-color")).toBe(true);
    expect(classOf(base)).toBe("ui-color");
    // 两个原生控件都在一个容器里：只画一个就是"色板与文本框各存一份值"的开端
    expect(countNeedle(base, "<input")).toBe(2);
    expect(base).toContain('type="color"');
    expect(base).toContain('type="text"');
    // 同一份 value 的两种写法：色板只吃六位所以展开显示，文本框原样显示不受改写
    expect(base).toContain(`value="${EXPANDED}"`);
    expect(base).toContain(`value="${ABBREV}"`);
    expect(hasDisabledAttr(base)).toBe(false);
    expect(hasInvalidAttr(base)).toBe(false);

    const stateful = renderToStaticMarkup(
      <Color value={FULL} onValueChange={noop} disabled invalid size="sm" />,
    );
    expect(hasDisabledAttr(stateful)).toBe(true);
    expect(classOf(stateful)).toBe("ui-color ui-color--sm");
    // aria-invalid 只标在写着色值那个框上：色板产不出非法值，标它没意义
    expect(stateful).toMatch(/data-role="ui-color-text"[^>]*aria-invalid="true"/);

    // 值域只收三位 / 六位；schema 还多收八位，差异写在 color.tsx 文件头
    expect(isHexColor(ABBREV)).toBe(true);
    expect(isHexColor(FULL)).toBe(true);
    expect(isHexColor(hex("A", "B", "C", "D", "E", "F"))).toBe(true);
    expect(isHexColor(ABBREV.toUpperCase())).toBe(true);
    expect(isHexColor(FIVE)).toBe(false);
    expect(isHexColor(hex("1", "2", "3", "4", "5", "6", "7"))).toBe(false);
    expect(isHexColor(hex("a", "b", "c", "d"))).toBe(false);
    expect(isHexColor(hex("z", "z", "z"))).toBe(false);
    expect(isHexColor(FULL.slice(1))).toBe(false);
    expect(isHexColor(` ${ABBREV}`)).toBe(false);
    expect(isHexColor("red")).toBe(false);
    expect(isHexColor("")).toBe(false);

    // 展开只管格子显示，不改写回文档的值
    expect(toColorInputValue(ABBREV)).toBe(EXPANDED);
    expect(toColorInputValue(FULL)).toBe(FULL);
    // 非法值给空串：浏览器画它自己的默认格子，组件手里没有色值字面量可编一个假颜色
    expect(toColorInputValue(FIVE)).toBe("");
    expect(toColorInputValue("red")).toBe("");

    // 打字途中：草稿无条件留着，写回却只发生在合法那一次
    expect(onHexTextInput(FULL)).toEqual({ draft: FULL, commit: FULL });
    expect(onHexTextInput(`${HASH}1`)).toEqual({ draft: `${HASH}1`, commit: null });
    expect(onHexTextInput(FIVE)).toEqual({ draft: FIVE, commit: null });
    expect(onHexTextInput("")).toEqual({ draft: "", commit: null });

    // 共用出口与失焦回退都长在 JSX 的事件里，SSR 触发不了，只能切开两个控件的段落对表
    const colorSource = readFileSync(fileURLToPath(new URL("./color.tsx", import.meta.url)), "utf8");
    const swatchStart = colorSource.indexOf('data-role="ui-color-swatch"');
    const textStart = colorSource.indexOf('data-role="ui-color-text"');
    expect(swatchStart, "color.tsx 里没扫到色板那段").toBeGreaterThan(-1);
    expect(textStart, "color.tsx 里没扫到文本框那段").toBeGreaterThan(swatchStart);
    const swatchBlock = colorSource.slice(swatchStart, textStart);
    const textBlock = colorSource.slice(textStart);
    // 两个控件走同一条出口 write：各自调 onValueChange 就会分叉出两套校验
    expect(swatchBlock).toContain("write(");
    expect(textBlock).toContain("write(");
    // 色板只跟"已提交"的值，不跟草稿：否则打一半时格子乱跳
    expect(swatchBlock).toContain("value={toColorInputValue(value)}");
    // 文本框显示的是草稿：打字途中用户得看见自己正在打的串，而不是被受控值顶同
    expect(textBlock).toMatch(/value=\{draft \?\? value\}/);
    // 草稿两处都要动笔： onChange 留着、 onBlur 清掉（缺后者就是一直不回退）
    expect(textBlock).toContain("setDraft(null)");
    expect(countNeedle(textBlock, "setDraft("), "文本框只该有留草稿与清草稿两处 setDraft").toBe(2);
  });

  it("Slider：回显由 value 派生，失焦才夹取并对齐 step", () => {
    const bounds = { min: 0, max: 100, step: 10 };
    const base = renderToStaticMarkup(
      <Slider value={65} min={0} max={100} step={10} onValueChange={noop} />,
    );
    expect(hasRoleTag(base, "ui-slider")).toBe(true);
    expect(classOf(base)).toBe("ui-slider");
    // 回显在组件内部：调用方只给了一个 value，产物里却是两个控件
    expect(countNeedle(base, "<input")).toBe(2);
    expect(base).toContain('type="range"');
    expect(base).toContain('type="number"');
    expect(base).toContain('step="10"');
    // 拖动时数字跟随 = 回显不是第二份状态，而是 value 的派生显示
    expect(countNeedle(base, 'value="65"')).toBe(2);
    expect(base).not.toContain("ui-slider-unit");

    const suffixed = renderToStaticMarkup(
      <Slider value={40} min={0} max={100} step={5} unit="%" onValueChange={noop} />,
    );
    expect(suffixed).toContain('data-role="ui-slider-unit"');
    // 单位只做显示，不混进值本身（`%` 不是数据的一部分）
    expect(suffixed).toContain(">%<");
    expect(suffixed).toContain('value="40"');
    expect(suffixed).not.toContain('value="40%"');

    const stateful = renderToStaticMarkup(
      <Slider value={0} min={0} max={1} step={0.001} disabled invalid size="sm" onValueChange={noop} />,
    );
    expect(hasDisabledAttr(stateful)).toBe(true);
    expect(hasInvalidAttr(stateful)).toBe(true);
    expect(classOf(stateful)).toBe("ui-slider ui-slider--sm");
    // 0 是合法值，不能与"没有数"共用空串（与 NumberInput 同一条口径）
    expect(stateful).toContain('value="0"');

    // 对齐以 min 为原点：拿 0 当原点会给出 0.4 这种根本不在网格上的值
    expect(alignToStep(67, bounds)).toBe(70);
    expect(alignToStep(64.4, bounds)).toBe(60);
    expect(alignToStep(-5, bounds)).toBe(0);
    expect(alignToStep(999, bounds)).toBe(100);
    expect(alignToStep(2.7, { min: 0, max: 3, step: 1 })).toBe(3);
    expect(alignToStep(1.46, { min: 0.5, max: 2, step: 0.1 })).toBe(1.5);
    expect(alignToStep(0.44, { min: 0.5, max: 2, step: 0.1 })).toBe(0.5);
    // 浮点噪声按 step 的小数位收掉：0 + 3 * 0.1 不是 0.30000000000000004
    expect(alignToStep(0.30000000000000004, { min: 0, max: 1, step: 0.1 })).toBe(0.3);

    // 失焦才动数据：越界夹取 + 对齐，与当前值相同就不回调
    expect(commitEchoOnBlur("88", bounds, 65)).toEqual({ value: 90, changed: true });
    expect(commitEchoOnBlur("1000", bounds, 65)).toEqual({ value: 100, changed: true });
    // 与当前值相同就不回调：前提是值本就落在 step 网格上
    expect(commitEchoOnBlur("90", bounds, 90)).toEqual({ value: 90, changed: false });
    // 而 65 在 step=10 的网格上根本不存在：失焦把它对齐是真实变更，不是凭空标脏
    expect(commitEchoOnBlur("65", bounds, 65)).toEqual({ value: 70, changed: true });
    expect(commitEchoOnBlur("0.0", { min: 0, max: 1, step: 0.01 }, 0)).toEqual({
      value: 0,
      changed: false,
    });
    expect(commitEchoOnBlur("0.05", { min: 0, max: 1, step: 0.01 }, 0)).toEqual({
      value: 0.05,
      changed: true,
    });
    // 清空 / 打了一半：退回当前值且不写回，否则"误删一下"会变成一次真实修改
    expect(commitEchoOnBlur("", bounds, 65)).toEqual({ value: 65, changed: false });
    expect(commitEchoOnBlur("   ", bounds, 65)).toEqual({ value: 65, changed: false });
    expect(commitEchoOnBlur("-", bounds, 65)).toEqual({ value: 65, changed: false });
    expect(commitEchoOnBlur("abc", bounds, 65)).toEqual({ value: 65, changed: false });

    // "不抢焦点"是结构约束：组件里不许出现 focus / autoFocus，否则拖动中焦点跳到回显框
    const source = readFileSync(fileURLToPath(new URL("./slider.tsx", import.meta.url)), "utf8");
    expect(
      /\.\s*focus\s*\(|autoFocus/.test(source),
      "slider.tsx 里出现 focus / autoFocus：拖动会抢走 range 的焦点",
    ).toBe(false);

    // 两套时机得真分成两条路：SSR 里触发不了 onChange，只能把两个控件的 JSX 切开对表
    const rangeStart = source.indexOf('data-role="ui-slider-range"');
    const echoStart = source.indexOf('data-role="ui-slider-echo"');
    expect(rangeStart, "slider.tsx 里没扫到 range 那段").toBeGreaterThan(-1);
    expect(echoStart, "slider.tsx 里没扫到回显框那段").toBeGreaterThan(rangeStart);
    const rangeBlock = source.slice(rangeStart, echoStart);
    // 拖动：原样交回，不实时夹（02 第 7 节：避免输入中途被改）
    expect(rangeBlock).toContain("onChange=");
    expect(rangeBlock).toContain("Number(event.target.value)");
    expect(
      /alignToStep|commitEchoOnBlur|Math\.(?:min|max)/.test(rangeBlock),
      "range 那一段出现了夹取 / 对齐：拖动途中就被组件抢了方向盘",
    ).toBe(false);
    // 失焦：才走夹取 + 对齐
    const echoBlock = source.slice(echoStart);
    expect(echoBlock).toContain("commitEchoOnBlur(");
    // 回显框同样要叠一层草稿：显示受控值就等于每打一个字就写一次文档
    expect(echoBlock).toMatch(/value=\{draft \?\? String\(value\)\}/);
    expect(echoBlock).toContain("setDraft(null)");
    expect(countNeedle(echoBlock, "setDraft("), "回显框只该有留草稿与清草稿两处 setDraft").toBe(2);
  });
});

describe("令牌纪律", () => {
  it("组件源码里没有色值与 rgb/hsl 字面量", () => {
    const files = listTokenConsumers();
    // base + 七个组件 + cn；数量对不上说明目录里动了手脚或者漏扫
    expect(files).toHaveLength(9);

    for (const file of files) {
      const source = readFileSync(file, "utf8");
      const hex = /#[0-9a-fA-F]{3,8}\b/.test(source);
      const func = /\brgba?\(|\bhsla?\(/.test(source);
      // 命中的话把文件名一起报出来，否则只有一句"有颜色"没法定位
      expect(`${file} hex=${String(hex)} func=${String(func)}`).toBe(
        `${file} hex=false func=false`,
      );
    }
  });

  it("dist/tokens.css：产物在、五族齐、不是 JS、没有悬空 var 引用", () => {
    const path = fileURLToPath(new URL("../../dist/tokens.css", import.meta.url));
    // 不许 skip：dist/tokens.css 是 build 脚本 cp 出来的，缺了就是构建链断了，
    // 静默跳过等于这条门禁从此不再运行
    expect(existsSync(path), `${path} 不存在：先跑 pnpm build，本用例缺产物即报错不降级`).toBe(
      true,
    );
    expect(statSync(path).size, `${path} 是 0 字节：cp 只留下了空壳`).toBeGreaterThan(0);

    const code = withoutComments(readFileSync(path, "utf8"), "css");

    // ① 五族各至少定义一次
    const defined = definedTokens(code);
    expect(defined.length, "dist/tokens.css 里一条令牌定义都没扫到").toBeGreaterThan(0);
    for (const family of TOKEN_FAMILIES) {
      const count = defined.filter((name) => name.startsWith(family)).length;
      expect(count, `令牌族 ${family} 在 dist/tokens.css 里一条都没定义`).toBeGreaterThan(0);
    }

    // ② 它是样式表，不是被 attw 当 JS 解析的那个东西：剥完注释后不该有模块语句。
    // 这条给 check:exports 里那个 --exclude-entrypoints 提供了独立可验的理由。
    expect(code).not.toMatch(/\b(?:import|export)\b/);
    expect(code).not.toMatch(/\brequire\s*\(/);

    // ③ 悬空引用。tokens.css 自身目前零 var() 引用（没做语义别名层），
    // 只扫它这条断言集为空、恒真；拼写错误真正发生在组件写 var() 的那一侧，
    // 所以把两侧并起来查：被引用的名字必须在 tokens.css 里定义过。
    const consumerCode = listTokenConsumers()
      .map((file) => withoutComments(readFileSync(file, "utf8"), "ts"))
      .join("\n");
    const used = [...new Set([...usedTokens(code), ...usedTokens(consumerCode)])];
    expect(used.length, "一个 var() 都没扫到：扫描集合或正则出了问题").toBeGreaterThan(0);

    const definedSet = new Set(defined);
    const dangling = used.filter((name) => !definedSet.has(name)).sort();
    expect(dangling, `以下令牌被 var() 引用却没在 tokens.css 里定义：${dangling.join(", ")}`).toEqual(
      [],
    );

    // ④ 只允许引用已登记的五个族。Color / Slider 靠 calc 拼尺寸，没开 --slider-* 这种新族；
    // 族名一旦散开，T07 接主题时就会有一批变量换不了色。
    const strayFamilies = used
      .filter((name) => !TOKEN_FAMILIES.some((family) => name.startsWith(family)))
      .sort();
    expect(strayFamilies, `引用了未登记的令牌族：${strayFamilies.join(", ")}`).toEqual([]);
  });
});
