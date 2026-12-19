/**
 * 框内裁剪的交互几何（T52）。
 *
 * 两个坐标系，别混：
 * - **可见区归一化**（本文件里所有 `pick`）：0–1，相对"元素框里现在看得到的那一块"。
 *   指针位置天然落在这个空间里（`getBoundingClientRect` 一除就有），与画布缩放、
 *   元素旋转都无关。
 * - **原图归一化**（`CropRect`）：0–1，相对整张原图。落库的只有它。
 *
 * 于是"在已经裁过的图上再裁一刀"就是一次复合：`composeCrop(旧, 新pick)`。
 * 这样用户看到什么就选什么，不需要在 UI 里反算已经放大了多少。
 */
import type { CropRect } from "@repo/schema";

/** 最小裁剪窗口（与 schema 的 `CROP_MIN_SIZE` 同值，UI 侧先夹住再落库） */
export const MIN_CROP = 0.02;

/** 可见区里拖出来的框 */
export interface CropPick {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export const FULL_CROP: CropRect = { x: 0, y: 0, width: 1, height: 1 };
export const FULL_PICK: CropPick = FULL_CROP;

export interface Point {
  readonly x: number;
  readonly y: number;
}

/** 保留 4 位小数：指针换算出的 0.39999999999999997 落进文档没必要 */
function round4(value: number): number {
  return Math.round(value * 1e4) / 1e4;
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

/**
 * 指针位移 → 一个"看得过去"的框：两点排序、夹进 [0,1]、保证不薄于 `MIN_CROP`。
 *
 * 反向拖动（从右下往左上）要能正常出框，所以先排序再算宽高；夹取之后如果
 * 窗口被边界压到小于 `MIN_CROP`，就把它往回推到刚好够大（贴着哪边就往里长）。
 */
export function cropFromCorners(a: Point, b: Point): CropPick {
  const x0 = clamp(Math.min(a.x, b.x), 0, 1);
  const y0 = clamp(Math.min(a.y, b.y), 0, 1);
  const x1 = clamp(Math.max(a.x, b.x), 0, 1);
  const y1 = clamp(Math.max(a.y, b.y), 0, 1);
  let width = Math.max(x1 - x0, MIN_CROP);
  let height = Math.max(y1 - y0, MIN_CROP);
  // 夹完再回头收一次：贴着右边/下边时不能靠"往右长"补齐，只能往左/上借
  let x = Math.min(x0, 1 - width);
  let y = Math.min(y0, 1 - height);
  x = Math.max(0, x);
  y = Math.max(0, y);
  width = Math.min(width, 1 - x);
  height = Math.min(height, 1 - y);
  return { x: round4(x), y: round4(y), width: round4(width), height: round4(height) };
}

/**
 * 复合：在 `base` 这个窗口里再取 `pick` 那一块。
 *
 * 这是"已经裁过的图再裁一刀"的全部数学——两次裁剪等价于一次，
 * 所以不必在文档里存裁剪历史。
 */
export function composeCrop(base: CropRect, pick: CropPick): CropRect {
  const width = base.width * pick.width;
  const height = base.height * pick.height;
  return {
    x: base.x + pick.x * base.width,
    y: base.y + pick.y * base.height,
    width,
    height,
  };
}

/** 是否等于"什么都没裁"：整图窗口直接删掉字段，而不是存一个 {0,0,1,1} */
export function isFullCrop(crop: CropRect | undefined): boolean {
  if (crop === undefined) return true;
  return (
    crop.x === 0 &&
    crop.y === 0 &&
    crop.width === 1 &&
    crop.height === 1
  );
}

/** 裁剪窗口在可见区里的显示矩形（百分比），给浮层画虚线用 */
export function pickToPercent(pick: CropPick): {
  left: string;
  top: string;
  width: string;
  height: string;
} {
  const round = (value: number): number => Math.round(value * 1e4) / 1e4;
  return {
    left: `${String(round(pick.x * 100))}%`,
    top: `${String(round(pick.y * 100))}%`,
    width: `${String(round(pick.width * 100))}%`,
    height: `${String(round(pick.height * 100))}%`,
  };
}
