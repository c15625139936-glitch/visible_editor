/**
 * 时间轴换算（T28-a）。
 *
 * 毫秒与像素之间只经 `pxPerMs` 一个倍率：视图层不许再乘第二遍（同 Viewport 的
 * CHG-023 纪律）。时间侧一律整数毫秒，像素侧才允许小数。
 */
import type { Scene } from "@repo/schema";

/** 缩放上下限：每毫秒 0.02–8 像素，即 1 秒显示 20–8000 像素 */
export const TIMELINE_ZOOM = { minPxPerMs: 0.02, maxPxPerMs: 8 } as const;

/** 缺省倍率：1 秒 = 80 像素，10 秒作品 800 像素，落在中区宽度量级 */
export const DEFAULT_PX_PER_MS = 0.08;

/** 窗口两侧预留的像素：滚动时提前备好一屏边缘，避免整屏闪白 */
export const OVERSCAN_PX = 120;

/** 刻度最小间距：低于它换更粗的步长，否则刻度糊成一片 */
export const MIN_TICK_PX = 48;

/** 条块最小宽度：短到看不见的块也要能点中 */
export const MIN_BLOCK_WIDTH_PX = 2;

/** 行高与刻度尺高度：纵向按轨道分组的两个度量 */
export const ROW_HEIGHT_PX = 22;
export const RULER_HEIGHT_PX = 20;

/** 测量失败时的视口宽度兜底（SSR / 无布局环境没有 clientWidth） */
export const FALLBACK_VIEWPORT_PX = 960;

/** 实测视口宽度上限：超大屏不因一次测量把窗口算到几十万毫秒 */
export const MAX_VIEWPORT_PX = 4096;

/** 浮点除法的 1e-9 级误差不该把窗口边界抬多 1 毫秒 */
const FLOAT_EPSILON_MS = 1e-6;

/** 刻度可选步长（毫秒），从小到大 */
const RULER_STEPS_MS = [100, 200, 500, 1000, 2000, 5000, 10000, 30000, 60000] as const;

export function clampPxPerMs(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return DEFAULT_PX_PER_MS;
  return Math.min(Math.max(value, TIMELINE_ZOOM.minPxPerMs), TIMELINE_ZOOM.maxPxPerMs);
}

/** 场景绝对起点：纯前缀和，不读 doc 之外的东西 */
export function sceneStarts(scenes: readonly Pick<Scene, "duration">[]): number[] {
  const starts: number[] = [];
  let cursor = 0;
  for (const scene of scenes) {
    starts.push(cursor);
    cursor += scene.duration;
  }
  return starts;
}

export function timelineTotalMs(scenes: readonly Pick<Scene, "duration">[]): number {
  let total = 0;
  for (const scene of scenes) total += scene.duration;
  return total;
}

export function msToPx(ms: number, pxPerMs: number): number {
  return ms * pxPerMs;
}

/** 像素回毫秒：取整到毫秒并对负值夹 0，倍率非法时退回缺省 */
export function pxToMs(px: number, pxPerMs: number): number {
  const ratio = pxPerMs <= 0 ? DEFAULT_PX_PER_MS : pxPerMs;
  return Math.max(0, Math.round(px / ratio));
}

export interface TimelineWindow {
  readonly startMs: number;
  readonly endMs: number;
}

/**
 * 可视窗口：滚动位置 → 毫秒区间。左侧夹到 0，右侧夹到左侧之上，
 * 倍率非法时退回缺省倍率，绝不让换算除零。
 */
export function visibleWindow(
  scrollLeftPx: number,
  viewportPx: number,
  pxPerMs: number,
  overscanPx: number = OVERSCAN_PX,
): TimelineWindow {
  const ratio = pxPerMs <= 0 ? DEFAULT_PX_PER_MS : pxPerMs;
  const leftPx = Math.max(0, scrollLeftPx - overscanPx);
  const rightPx = Math.max(leftPx, scrollLeftPx + Math.max(0, viewportPx) + overscanPx);
  return {
    startMs: Math.max(0, Math.floor(leftPx / ratio + FLOAT_EPSILON_MS)),
    endMs: Math.ceil(rightPx / ratio - FLOAT_EPSILON_MS),
  };
}

/** 刻度步长：第一个能让间距 ≥ MIN_TICK_PX 的候选 */
export function rulerStepMs(pxPerMs: number): number {
  const ratio = pxPerMs <= 0 ? DEFAULT_PX_PER_MS : pxPerMs;
  for (const step of RULER_STEPS_MS) {
    if (step * ratio >= MIN_TICK_PX) return step;
  }
  return RULER_STEPS_MS[RULER_STEPS_MS.length - 1] ?? 60000;
}
