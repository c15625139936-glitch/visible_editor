import { describe, expect, it } from "vitest";
import {
  DEFAULT_VIEW_PREF,
  VIEW_PREF_STORAGE_KEY,
  gridSnapSteps,
  normalizeViewPref,
  readViewPref,
  storeViewPref,
  toggleViewPref,
  type ViewPrefStorage,
} from "./view-pref.ts";

function memoryStorage(seed?: string): ViewPrefStorage & { readonly data: Map<string, string> } {
  const data = new Map<string, string>();
  if (seed !== undefined) data.set(VIEW_PREF_STORAGE_KEY, seed);
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
  };
}

/** 1280×720 画布：50 画布 px 的格子 → x 步长 50/1280、y 步长 50/720 */
const CANVAS = { width: 1280, height: 720 };

describe("view-pref · 读写", () => {
  it("没有落盘时给默认：网格关、吸附开", () => {
    expect(readViewPref(memoryStorage())).toEqual({ grid: false, snap: true });
    expect(DEFAULT_VIEW_PREF).toEqual({ grid: false, snap: true });
  });

  it("存进去读回来是同一份", () => {
    const storage = memoryStorage();
    expect(storeViewPref(storage, { grid: true, snap: false })).toEqual({ grid: true, snap: false });
    expect(readViewPref(storage)).toEqual({ grid: true, snap: false });
  });

  it("坏 JSON / 非对象 / 缺字段一律回落默认，不抛异常", () => {
    expect(readViewPref(memoryStorage("{不是 json"))).toEqual(DEFAULT_VIEW_PREF);
    expect(readViewPref(memoryStorage("42"))).toEqual(DEFAULT_VIEW_PREF);
    expect(readViewPref(memoryStorage("null"))).toEqual(DEFAULT_VIEW_PREF);
  });

  it("字符串 \"true\" 不算 true：只认字面布尔", () => {
    expect(normalizeViewPref({ grid: "true", snap: 1 })).toEqual({ grid: false, snap: false });
    expect(normalizeViewPref({ grid: true, snap: true })).toEqual({ grid: true, snap: true });
  });

  it("localStorage 抛异常时读回落默认、写不炸", () => {
    const broken: ViewPrefStorage = {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };
    expect(readViewPref(broken)).toEqual(DEFAULT_VIEW_PREF);
    expect(storeViewPref(broken, { grid: true, snap: true })).toEqual({ grid: true, snap: true });
  });

  it("toggle 只翻那一格，其它保持", () => {
    expect(toggleViewPref({ grid: false, snap: true }, "grid")).toEqual({ grid: true, snap: true });
    expect(toggleViewPref({ grid: true, snap: true }, "snap")).toEqual({ grid: true, snap: false });
  });
});

describe("view-pref · gridSnapSteps", () => {
  it("网格开 + 吸附开 → 按轴换算成相对步长", () => {
    expect(gridSnapSteps({ grid: true, snap: true }, CANVAS, 1)).toEqual({
      stepX: 50 / 1280,
      stepY: 50 / 720,
    });
  });

  it("网格关 → 不吸（吸看不见的格点会让元素莫名跳动）", () => {
    expect(gridSnapSteps({ grid: false, snap: true }, CANVAS, 1)).toBeUndefined();
  });

  it("吸附关 → 网格吸附也不吸", () => {
    expect(gridSnapSteps({ grid: true, snap: false }, CANVAS, 1)).toBeUndefined();
  });

  it("缩得太小、格线在屏幕上都画不出来（<4px）→ 不吸", () => {
    // 50 * 0.05 = 2.5px < MIN_GRID_PX(4)
    expect(gridSnapSteps({ grid: true, snap: true }, CANVAS, 0.05)).toBeUndefined();
    // 50 * 0.1 = 5px，画得出来 → 吸
    expect(gridSnapSteps({ grid: true, snap: true }, CANVAS, 0.1)).toEqual({
      stepX: 50 / 1280,
      stepY: 50 / 720,
    });
  });

  it("画布尺寸为 0 时给 undefined（除零会得到 Infinity 步长）", () => {
    expect(gridSnapSteps({ grid: true, snap: true }, { width: 0, height: 720 }, 1)).toBeUndefined();
  });
});
