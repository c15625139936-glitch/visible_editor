/**
 * 主题偏好的落盘（T07-b）。
 *
 * 主题不是作品数据：不进 doc、不进撤销栈、不随项目同步。一条 localStorage 键，
 * 一台机器一个偏好，跨项目生效——所以它属于宿主（apps/editor），不属于 @repo/ui。
 *
 * 读写都收敛在本文件：`readStoredTheme` 必须能吃「浏览器禁用 localStorage」
 * 这种真实情况（隐私模式 / SSR / 测试桩），内部吞掉异常回落默认，
 * 而不是让 TopBar 到处 try/catch。
 */
import { defaultTheme, readTheme, themeNames, type ThemeName } from "@repo/ui";

export const THEME_STORAGE_KEY = "ve-theme";

export interface ThemeStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function readStoredTheme(storage: ThemeStorage): ThemeName {
  try {
    return readTheme(storage.getItem(THEME_STORAGE_KEY));
  } catch {
    return defaultTheme;
  }
}

export function storeTheme(storage: ThemeStorage, theme: ThemeName): ThemeName {
  try {
    storage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // 落盘失败不影响本次生效：属性已经写到 documentElement 上了
  }
  return theme;
}

/** 轮换用：顺序只取 `themeNames`，不在这里抄第二份 */
export function nextTheme(current: ThemeName): ThemeName {
  const index = themeNames.indexOf(current);
  return themeNames[(index + 1) % themeNames.length] ?? defaultTheme;
}
