/**
 * 视图偏好：网格显示 + 吸附总开关（T48c，PRD `E-07`「网格与吸附可分别开关」）。
 *
 * 和 `theme-pref` 同一类东西：**界面偏好，不是作品数据**。
 * 不进 doc、不进撤销栈、不随项目同步，一条 localStorage 键管一台机器。
 *
 * 两个开关的分工（这里定死，UI 上不再解释第二遍）：
 * - `grid`：网格线**看不看得见**；
 * - `snap`：吸附**吸不吸**（边 / 中线 / 等距 / 网格，一起管）。
 *
 * 网格吸附要求两者同时成立：吸到一个看不见的格点，用户只会觉得"元素自己跳了一下"。
 * 所以 `gridSnapSteps` 把这条规则写成一个可单测的纯函数，而不是散在组件里两处 if。
 */
import { GRID_MAJOR_PX, gridStep, type SnapGrid } from "@repo/editor-ui";

export const VIEW_PREF_STORAGE_KEY = "ve-view-pref";

export interface ViewPref {
  /** 显示网格线 */
  readonly grid: boolean;
  /** 吸附总开关（含网格吸附） */
  readonly snap: boolean;
}

/**
 * 默认值：网格**关**、吸附**开**。
 *
 * 网格关：画布默认干净，且不在用户没要求时引入网格吸附（否则老用户升级后
 * 所有拖动都会跳到 50px 栅格上，感觉像坏了）。
 * 吸附开：贴边对齐是这个编辑器最常用的动作，默认没有会立刻被抱怨。
 */
export const DEFAULT_VIEW_PREF: ViewPref = { grid: false, snap: true };

export interface ViewPrefStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/**
 * 把任意输入收敛成合法偏好。
 *
 * 只认字面 `true`：`"true"`（字符串）、`1`、`{}` 一律不认——
 * localStorage 里的东西可能是上一版、手改的、或者别的应用同名键，
 * 猜着解释只会让"为什么我的设置自己变了"变成悬案。
 */
export function normalizeViewPref(raw: unknown): ViewPref {
  if (typeof raw !== "object" || raw === null) return DEFAULT_VIEW_PREF;
  const candidate = raw as { grid?: unknown; snap?: unknown };
  return {
    grid: candidate.grid === true,
    snap: candidate.snap === true,
  };
}

export function readViewPref(storage: ViewPrefStorage): ViewPref {
  try {
    const text = storage.getItem(VIEW_PREF_STORAGE_KEY);
    if (text === null) return DEFAULT_VIEW_PREF;
    return normalizeViewPref(JSON.parse(text) as unknown);
  } catch {
    // 隐私模式抛异常、旧数据不是 JSON：一律回落默认，不让首屏因为一个偏好崩掉
    return DEFAULT_VIEW_PREF;
  }
}

export function storeViewPref(storage: ViewPrefStorage, pref: ViewPref): ViewPref {
  try {
    storage.setItem(VIEW_PREF_STORAGE_KEY, JSON.stringify(pref));
  } catch {
    // 落盘失败不影响本次生效：state 已经在 DOM 上了
  }
  return pref;
}

export function toggleViewPref(pref: ViewPref, key: keyof ViewPref): ViewPref {
  return { ...pref, [key]: !pref[key] };
}

/**
 * 给 `snapMove` 的网格步长；返回 `undefined` 就是"这一帧不做网格吸附"。
 *
 * 三个否决条件，每一个都有明确理由：
 * 1. `grid` 关 → 格线看不见，吸了就是莫名跳动；
 * 2. `snap` 关 → 用户明确说了不要吸附，网格吸附也是吸附；
 * 3. 当前缩放下格线已被 `gridStep` 判为过密（屏幕间距 < 4px）→ 屏幕上是一片灰，
 *    吸上去同样看不见格线。
 *
 * 步长按轴换算成相对单位：x 除画布宽、y 除画布高，与 `transform` 的口径一致。
 */
export function gridSnapSteps(
  pref: ViewPref,
  canvas: { readonly width: number; readonly height: number },
  scale: number,
): SnapGrid | undefined {
  if (!pref.grid || !pref.snap) return undefined;
  if (gridStep(scale, GRID_MAJOR_PX) === null) return undefined;
  if (canvas.width <= 0 || canvas.height <= 0) return undefined;
  return { stepX: GRID_MAJOR_PX / canvas.width, stepY: GRID_MAJOR_PX / canvas.height };
}
