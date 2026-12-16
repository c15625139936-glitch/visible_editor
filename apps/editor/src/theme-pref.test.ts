/**
 * 主题偏好（Node 用例）：落盘口径与轮换顺序。
 * 不测 DOM——`applyTheme` 的落点由 packages/ui 的 theme.test.ts 负责。
 */
import { describe, expect, it } from "vitest";
import type { ThemeStorage } from "./theme-pref.ts";
import { THEME_STORAGE_KEY, nextTheme, readStoredTheme, storeTheme } from "./theme-pref.ts";

function memory(initial: Record<string, string> = {}): ThemeStorage & { dump(): Record<string, string> } {
  const data: Record<string, string> = { ...initial };
  return {
    getItem: (key) => data[key] ?? null,
    setItem: (key, value) => {
      data[key] = value;
    },
    dump: () => data,
  };
}

describe("主题偏好", () => {
  it("没存过 = 默认亮色（不是空字符串，也不是抛错）", () => {
    expect(readStoredTheme(memory())).toBe("light");
  });

  it("存了认不出的值（历史遗留 / 手工改）回落默认，不抛错", () => {
    expect(readStoredTheme(memory({ [THEME_STORAGE_KEY]: "solarized" }))).toBe("light");
  });

  it("落盘写的是偏好键，读回来是同一套名字", () => {
    const storage = memory();
    expect(storeTheme(storage, "contrast")).toBe("contrast");
    expect(storage.dump()[THEME_STORAGE_KEY]).toBe("contrast");
    expect(readStoredTheme(storage)).toBe("contrast");
  });

  it("轮换按三套循环，不跳过也不重复", () => {
    expect(nextTheme("light")).toBe("dark");
    expect(nextTheme("dark")).toBe("contrast");
    expect(nextTheme("contrast")).toBe("light");
  });

  it("storage 抛错（隐私模式）时读回落默认，而不是让界面崩", () => {
    const broken: ThemeStorage = {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("SecurityError");
      },
    };
    expect(readStoredTheme(broken)).toBe("light");
    expect(storeTheme(broken, "dark")).toBe("dark");
  });
});
