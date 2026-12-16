/**
 * 主题切换（T07）。只做「名字 -> 根节点属性」这一层映射：
 * 真正的色值全在 `tokens.css`，这里多一个色值就说明主题逻辑漏进了 TS。
 *
 * `light` 刻意不写属性：`:root` 就是亮色基线，写 `data-theme="light"` 会让
 * 「默认态」与「显式选亮色」变成两个可区分的状态，而它们本该等价。
 */
export type ThemeName = "light" | "dark" | "contrast";

// 命名走小驼峰：editor-ui 的反向守卫按「大写开头 = 面板原语」判定（^[A-Z] 过滤），
// 把主题列表写成 THEMES 会被判成「导出但无人绑定」。改名字而不是改守卫。
export const themeNames: readonly ThemeName[] = ["light", "dark", "contrast"];

export const defaultTheme: ThemeName = "light";

/** 给根节点用的属性；light 返回空对象（删掉属性即回到基线） */
export function themeAttributes(theme: ThemeName): Record<string, string> {
  return theme === "light" ? {} : { "data-theme": theme };
}

/** URL / localStorage / DOM 属性上读回来的值，认不出的一律回落到默认 */
export function readTheme(value: string | null | undefined): ThemeName {
  return value === "dark" || value === "contrast" ? value : defaultTheme;
}

/** 把主题写到 `document.documentElement`；返回实际生效的名字 */
export function applyTheme(theme: ThemeName, root?: HTMLElement): ThemeName {
  const target = root ?? (typeof document === "undefined" ? undefined : document.documentElement);
  if (target !== undefined) {
    for (const key of Object.keys(themeAttributes("dark"))) target.removeAttribute(key);
    const attrs = themeAttributes(theme);
    for (const [key, value] of Object.entries(attrs)) target.setAttribute(key, value);
  }
  return theme;
}
