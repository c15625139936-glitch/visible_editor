/**
 * M4 主题令牌门禁（源码扫描，不是断言样式）。
 *
 * 为什么放在 editor-ui 而不是 apps/editor：这里要读文件系统，`apps/editor` 的 tsconfig
 * 只挂 `vite/client`，`node:fs` 过不了 typecheck；editor-ui 已有同类的扫描用例。
 *
 * 钉三件事：
 * ① 三套主题各自备齐 8 个语义色键——**键缺一个，深色下就白一块**（`var(--x, #fff)` 会静默走 fallback）；
 * ② 暗色下浮层底必须亮过面板底，否则菜单和面板糊成一片；
 * ③ 组件源码里不许再出现白色底/危险淡底的裸色值——断样式只能守住点过的那几处，扫源码能守住下一次。
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { defaultTheme, themeNames } from "@repo/ui";

const ROOT = resolve(process.cwd(), "../..");

function readText(path: string): string {
  return readFileSync(join(ROOT, path), "utf8");
}

describe("M4 默认深色", () => {
  it("默认主题是 dark，三套主题名不变", () => {
    expect(defaultTheme).toBe("dark");
    expect([...themeNames]).toEqual(["light", "dark", "contrast"]);
  });
});

describe("M4 语义色键齐备", () => {
  const css = readText("packages/ui/src/tokens.css");

  /** 每个主题块单独切片：键写在别的主题里不算数，写在注释里也不算 */
  function themeBlock(selector: string): string {
    const start = css.indexOf(selector);
    expect(start).toBeGreaterThan(-1);
    const open = css.indexOf("{", start);
    const close = css.indexOf("}", open);
    return css.slice(open, close);
  }

  const blocks: readonly [string, string][] = [
    ["light", ":root"],
    ["dark", '[data-theme="dark"]'],
    ["contrast", '[data-theme="contrast"]'],
  ];

  const keys = [
    "--color-bg-raised",
    "--color-bg-input",
    "--color-bg-selected",
    "--color-bg-danger-soft",
    "--color-bg-control",
    "--color-grid-major",
    "--color-grid-minor",
    "--color-success",
    "--color-warning",
    "--color-danger",
    "--color-danger-contrast",
  ] as const;

  for (const [name, selector] of blocks) {
    it(`${name} 备齐 ${String(keys.length)} 个语义色键`, () => {
      const block = themeBlock(selector);
      for (const key of keys) expect(block).toContain(`${key}:`);
    });
  }

  it("暗色主题声明 color-scheme: dark（否则原生滚动条/下拉仍是浅色）", () => {
    expect(themeBlock('[data-theme="dark"]')).toContain("color-scheme: dark");
    expect(themeBlock(":root")).toContain("color-scheme: light");
  });

  it("暗色下浮层底亮过面板底（菜单不能和面板同色）", () => {
    const dark = themeBlock('[data-theme="dark"]');
    expect(dark).toContain("--color-bg-surface: #17171a");
    expect(dark).toContain("--color-bg-raised: #1f1f23");
  });
});

describe("M4 裸色值门禁", () => {
  const FORBIDDEN: readonly RegExp[] = [/["'(]#fff\b/i, /["'(]#ffffff\b/i, /["'(]#FEF2F2\b/i];

  function walk(dir: string, out: string[] = []): string[] {
    for (const entry of readdirSync(join(ROOT, dir))) {
      const rel = join(dir, entry);
      const abs = join(ROOT, rel);
      if (statSync(abs).isDirectory()) {
        if (entry === "node_modules" || entry === "dist") continue;
        walk(rel, out);
      } else if (/\.(tsx|ts)$/.test(entry) && !/\.test\.(tsx|ts)$/.test(entry)) {
        out.push(rel);
      }
    }
    return out;
  }

  const files = [...walk("apps/editor/src"), ...walk("packages/editor-ui/src")];

  it("扫描面覆盖两个包的源码", () => {
    expect(files.length).toBeGreaterThan(50);
  });

  it("没有白色 / 危险淡底的裸色值", () => {
    const offenders = files.filter((rel) =>
      FORBIDDEN.some((pattern) => pattern.test(readText(rel))),
    );
    expect(offenders).toEqual([]);
  });
});
