/**
 * 画布视口的纯几何（T18）。
 *
 * 零 React、零 DOM：缩放、适配、网格间距都只是数，能在 Node 里逐条断言。
 * 手势（wheel / 空格拖拽 / 惯性）一律不在这里，属 T19 / T30——
 * 本文件只回答"给定点位与倍率，画面该摆在哪"。
 *
 * 坐标口径与 X05 的 geometry 一致：
 *   screen = canvas · scale + offset，transform-origin 取 `0 0` 才成立。
 * 所以 offset 的单位是**屏幕 px**，canvas 尺寸的单位是画布 px，
 * 两者不是一回事，别在调用处混着加减。
 */

/** 缩放下限。0.1 即 10%，再小元素就成一个点，命中测试也没意义（05 的 T18 验收写 10%–400%） */
export const MIN_SCALE = 0.1;
/** 缩放上限。4 即 400%，再大没有可读内容，只有像素 */
export const MAX_SCALE = 4;
/** fitScale 的默认四周留白（屏幕 px）：贴边时缩放手柄与宿主工具条会压住画布边缘 */
export const FIT_PADDING = 24;
/** 屏幕间距低于它就返回 null：再密的网格在屏幕上只是一片灰，不如不画 */
export const MIN_GRID_PX = 4;

/**
 * 主线间距（画布单位），也是网格吸附的步长（T48c）。
 *
 * 放在这里而不是 `Viewport.tsx` 里，是因为它现在有第二个消费者：
 * 画线的人和吸附的人必须用同一个数，否则"吸到的格点"和"画出来的格线"对不上。
 * 注意它是**画布 px**：换到相对坐标要除以各自轴的画布尺寸（x 除宽、y 除高），
 * 因为 `toPixelRect` 里 y 也乘 `canvas.width` 的那套口径不适用于网格。
 */
export const GRID_MAJOR_PX = 50;
/** 次线间距（画布单位）：主线的 1/5，只作视觉参考，不参与吸附 */
export const GRID_MINOR_PX = 10;

/** 视口里的一个屏幕点（相对视口外框左上角），单位 px */
export interface ViewportPoint {
  x: number;
  y: number;
}

/** 一帧视口状态：倍率 + 画布原点相对视口左上角的屏幕偏移 */
export interface ViewportTransform {
  scale: number;
  offset: ViewportPoint;
}

/**
 * 把倍率夹进 `[MIN_SCALE, MAX_SCALE]`。
 *
 * NaN 原样传出去（`Math.max(NaN, 0.1)` 是 NaN），不悄悄变成边界值：
 * 视口跳回 100% 或 400% 会让用户以为是自己的拖动算错了，
 * 而 NaN 会立刻在下一处样式里露出来，好查。
 */
export function clampScale(scale: number): number {
  return Math.min(Math.max(scale, MIN_SCALE), MAX_SCALE);
}

/** 屏幕点 → 画布坐标（不含缩放后的位移） */
export function screenToCanvas(point: ViewportPoint, transform: ViewportTransform): ViewportPoint {
  return {
    x: (point.x - transform.offset.x) / transform.scale,
    y: (point.y - transform.offset.y) / transform.scale,
  };
}

/** 画布坐标 → 屏幕点 */
export function canvasToScreen(point: ViewportPoint, transform: ViewportTransform): ViewportPoint {
  return {
    x: point.x * transform.scale + transform.offset.x,
    y: point.y * transform.scale + transform.offset.y,
  };
}

/**
 * 以指针为锚点缩放。
 *
 * 锚点的定义：缩放前后，`pointer` 这个屏幕位置下面压着的**画布坐标**不变。
 * 做法是先反解出指针下的画布点，再让新 offset 把这个点重新按新倍率送回指针位置：
 *   offset' = pointer − canvas · nextScale
 * `nextScale` 在函数内部夹取（调用方常常是滚轮增量，越界很常见），
 * 返回的 `scale` 就是夹取后的实际倍率，宿主拿它回写状态即可，不必再夹一次。
 */
export function zoomAt(
  scale: number,
  offset: ViewportPoint,
  pointer: ViewportPoint,
  nextScale: number,
): ViewportTransform {
  const clamped = clampScale(nextScale);
  const anchor = screenToCanvas(pointer, { scale, offset });
  return {
    scale: clamped,
    offset: {
      x: pointer.x - anchor.x * clamped,
      y: pointer.y - anchor.y * clamped,
    },
  };
}

/**
 * contain 适配：画布完整放进容器，四周留 padding。
 *
 * 取两轴里更小的那个（contain 而不是 cover / fill），结果再夹进允许区间——
 * 容器被压得比 padding 还窄时，返回下限也比返回 0 或负数好（负倍率会让画面翻面）。
 * 与 `<SceneRenderer>` 的 `transform: scale()` 同理，这里不改画布自身的像素尺寸。
 */
export function fitScale(
  canvasW: number,
  canvasH: number,
  boxW: number,
  boxH: number,
  padding = FIT_PADDING,
): number {
  const innerW = boxW - padding * 2;
  const innerH = boxH - padding * 2;
  return clampScale(Math.min(innerW / canvasW, innerH / canvasH));
}

/**
 * 网格线在屏幕上的间距；太密返回 null（不画）。
 *
 * `base` 是画布单位下的间距（主线 50、次线 10），乘当前倍率才是屏幕像素。
 * 只认有限值：NaN / Infinity 一律 null，免得把 `NaNpx` 写进 CSS 让整条 background-image 失效。
 */
export function gridStep(scale: number, base: number): number | null {
  const px = base * scale;
  return Number.isFinite(px) && px >= MIN_GRID_PX ? px : null;
}
