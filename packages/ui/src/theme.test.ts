/**
 * T07 三套主题（Node 用例）。仓库不引 jsdom，所以 `applyTheme` 留了可注入的根节点参数，
 * 这条参数不是为测试开的后门：SSR / 多窗口场景同样需要一个非 `document` 的目标。
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { applyTheme, defaultTheme, readTheme, themeAttributes, themeNames } from "./theme";

// 读 src 而不是 dist：用例不该依赖「先 build 过」这个前置
const CSS = readFileSync(fileURLToPath(new URL("./tokens.css", import.meta.url)), "utf8");

const COLOR_FAMILIES = [
  "--color-bg",
  "--color-bg-surface",
  "--color-bg-disabled",
  "--color-text",
  "--color-text-muted",
  "--color-text-disabled",
  "--color-border",
  "--color-border-strong",
  "--color-border-invalid",
  "--color-accent",
  "--color-accent-contrast",
];

function blockOf(selector: string): string {
  const start = CSS.indexOf(selector + " {");
  if (start === -1) throw new Error(`tokens.css 缺 ${selector} 块`);
  const end = CSS.indexOf("}", start);
  return CSS.slice(start, end);
}

describe("tokens.css 三套主题", () => {
  it(":root 与 dark / contrast 三块都齐 11 个色族", () => {
    for (const selector of [":root", '[data-theme="dark"]', '[data-theme="contrast"]']) {
      const block = blockOf(selector);
      for (const family of COLOR_FAMILIES) {
        expect(block, `${selector} 缺 ${family}`).toContain(family + ":");
      }
    }
  });

  it("主题只覆盖颜色族：间距 / 圆角 / 字号不许随主题变", () => {
    for (const selector of ['[data-theme="dark"]', '[data-theme="contrast"]']) {
      const block = blockOf(selector);
      expect(block).not.toContain("--space-");
      expect(block).not.toContain("--radius-");
      expect(block).not.toContain("--font-");
    }
  });

  it("每套主题都有 accent-contrast：这个缺了就等于允许强调色上的文字不可读", () => {
    for (const selector of [":root", '[data-theme="dark"]', '[data-theme="contrast"]']) {
      expect(blockOf(selector)).toContain("--color-accent-contrast:");
    }
  });
});

describe("主题名与根节点映射", () => {
  it("恰好三套，默认是 light", () => {
    expect(themeNames).toHaveLength(3);
    expect(defaultTheme).toBe("light");
  });

  it("light 不写属性（默认态与显式选亮色必须等价）", () => {
    expect(themeAttributes("light")).toEqual({});
    expect(themeAttributes("dark")).toEqual({ "data-theme": "dark" });
  });

  it("读回来的值认不出就回落默认，不抛错", () => {
    expect(readTheme("dark")).toBe("dark");
    expect(readTheme("contrast")).toBe("contrast");
    expect(readTheme("light")).toBe("light");
    expect(readTheme(null)).toBe("light");
    expect(readTheme("solarized")).toBe("light");
  });

  it("applyTheme 的落点是根节点本身：dark/contrast 写入，light 抹掉", () => {
    // 假根节点同时支持 setAttribute 与 dataset 两种写法：用例只断言「根节点上有没有这个属性」，
    // 不锁定实现走哪条 API。写 data-theme="light" 会让默认态与显式选亮色变成两套 CSS 路径，
    // 而 tokens.css 里根本没有 [data-theme="light"] 块，所以 light 必须是「把属性删掉」。
    const attrs = new Map<string, string>();
    const dataset = new Proxy({} as Record<string, string>, {
      set: (_t, key, value) => {
        attrs.set(`data-${String(key)}`, String(value));
        return true;
      },
      deleteProperty: (_t, key) => {
        attrs.delete(`data-${String(key)}`);
        return true;
      },
    });
    const root = {
      setAttribute: (key: string, value: string): void => {
        attrs.set(key, value);
      },
      removeAttribute: (key: string): void => {
        attrs.delete(key);
      },
      dataset,
    } as unknown as HTMLElement;

    expect(applyTheme("dark", root)).toBe("dark");
    expect(attrs.get("data-theme")).toBe("dark");

    expect(applyTheme("contrast", root)).toBe("contrast");
    expect(attrs.get("data-theme")).toBe("contrast");

    expect(applyTheme("light", root)).toBe("light");
    expect(attrs.has("data-theme")).toBe(false);
  });
});
