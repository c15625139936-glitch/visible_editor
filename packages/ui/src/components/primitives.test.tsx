/**
 * 五个原语的 DOM 合同（T08 验收）。
 *
 * 用 react-dom/server 的 renderToStaticMarkup，不引 jsdom：这一层要断言的是
 * "属性有没有落到原生元素上"，字符串匹配足够；真实交互（打字、点按）
 * 由 onChange / onClick 直连原生事件，没有自定义状态可测。
 *
 * 反查用属性正则而不是 `toContain("disabled")`：禁用态的样式里带着
 * `var(--color-bg-disabled)`，光看子串会把令牌名当成属性命中。
 */
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Input } from "./input";
import { NumberInput, parseNumberInput } from "./number-input";
import { Select } from "./select";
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

  it("Select：选中项带 selected，而不是 select 上写 value", () => {
    const base = renderToStaticMarkup(
      <Select value="contain" options={OPTIONS} onValueChange={noop} />,
    );
    expect(hasRoleTag(base, "ui-select")).toBe(true);
    // 原生 select 的受控态体现在 option[selected]；SSR 不会把 value 写到 select 上
    expect(base).toMatch(/<option value="contain"[^>]*selected=""/);
    expect(base).toMatch(/<option value="cover"[^>]*>/);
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
});

describe("令牌纪律", () => {
  it("组件源码里没有色值与 rgb/hsl 字面量", () => {
    const here = new URL("./", import.meta.url);
    const files = readdirSync(here)
      .filter((name) => /\.tsx?$/.test(name) && !name.includes(".test."))
      .map((name) => fileURLToPath(new URL(name, here)));
    files.push(fileURLToPath(new URL("../cn.ts", import.meta.url)));
    // base + 五个组件 + cn；数量对不上说明目录里动了手脚或者漏扫
    expect(files).toHaveLength(7);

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
});
