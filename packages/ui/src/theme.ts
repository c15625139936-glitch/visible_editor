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

/**
 * 默认深色。
 *
 * 编辑器是"长时间盯着一块画面"的工具，深色是这类工具的行业基线（剪映 / PR / AE 全是深色）：
 * 浅色底会把注意力从画布拉到界面上，也让画布边缘发灰。`light` 仍保留，作者自己切得回去。
 * 这不是审美偏好，是"默认值该站在谁的立场"——站在看作品的人那边，而不是看界面的人那边。
 */
export const defaultTheme: ThemeName = "dark";

/** 给根节点用的属性；light 返回空对象（删掉属性即回到基线） */
export function themeAttributes(theme: ThemeName): Record<string, string> {
  return theme === "light" ? {} : { "data-theme": theme };
}

/** URL / localStorage / DOM 属性上读回来的值，认不出的一律回落到默认 */
export function readTheme(value: string | null | undefined): ThemeName {
  // 必须对着 themeNames 判，不能硬写 `=== "dark" || === "contrast"`：
  // 那样在默认主题改成 dark 之后，用户明确选的 "light" 会被当成"认不出"打回 dark，
  // 表现为「切到亮色、刷新又变深色」。认得出的值一律原样返回，只有真的不认识才回落。
  return themeNames.includes(value as ThemeName) ? (value as ThemeName) : defaultTheme;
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
