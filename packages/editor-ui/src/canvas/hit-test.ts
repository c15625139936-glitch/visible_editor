/**
 * 命中与拖动的纯换算（T19）。
 *
 * 零 React、零 DOM：这里只回答"屏幕上挪了这么多像素，等于文档里挪了多少相对值"。
 * 期望它出错时能在 Node 里逐条断言，所以采样点（clientX / clientY）由调用方喂进来，
 * 组件只负责在 pointermove 里把它转成一次回调。
 *
 * 归一口径（CHG-013，与 @repo/renderer 的 toPixelRect 成对）：
 *   位置 x 按画布**宽**归一，位置 y 按画布**高**归一；
 *   而元素的 width 与 height 都按画布**宽**归一。
 * 于是本函数的 dx 除以 `canvasW · scale`、dy 除以 `canvasH · scale`，
 * 看着像"忘了统一除以 W"——它确实不是统一除以 W：**位置**铺满两轴，**尺寸**只按宽取等比。
 * 后面做缩放手柄（T24）时高度增量要除以 `canvasW · scale`（跟着宽度走），
 * 别顺手复用这里的 dy，那是两套不同的换算。
 *
 * 本文件**只有换算**：什么该选中、什么该起拖、锁不锁，全部在 `drag-state.ts`。
 * 两者都零 React，所以拖动路径的数学与决定都能在 Node 里逐条断言。
 */

/** 一次换算所需的画布度量：画布尺寸（画布 px）与显示倍率（屏幕 px / 画布 px） */
export interface CanvasMetrics {
  canvasW: number;
  canvasH: number;
  scale: number;
}

/** 文档里的相对增量，0–1 量纲（不是 px，也不是百分比） */
export interface RelativeDelta {
  dx: number;
  dy: number;
}

/** 拖动过程中的上一个屏幕采样点，单位屏幕 px（浏览器 clientX / clientY 原样） */
export interface DragAnchor {
  clientX: number;
  clientY: number;
}

/**
 * 屏幕位移 → 相对位移增量。
 *
 * `scale` 在这里必须参与：视口把画布面缩放了 `scale` 倍，鼠标走 100 屏幕 px
 * 只相当于走 `100 / scale` 画布 px。倍率为 0 时结果变成 Infinity，
 * 与 clampScale 一样不做静默兜底——那属于宿主的非法状态，早暴露早好。
 */
export function screenDeltaToRelative(
  dx: number,
  dy: number,
  metrics: CanvasMetrics,
): RelativeDelta {
  return {
    dx: dx / (metrics.canvasW * metrics.scale),
    dy: dy / (metrics.canvasH * metrics.scale),
  };
}

/** 把相对值夹回 0–1（元素的 x / y / width / height 都是 Ratio） */
export function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/** pointerdown 时立一个采样点，之后的每次 pointermove 都相对它取增量 */
export function beginDrag(clientX: number, clientY: number): DragAnchor {
  return { clientX, clientY };
}

/**
 * 处理一次 pointermove：给出这一次挪出的相对增量，并把采样点推到当前位置。
 *
 * 状态（anchor）由调用方的 ref 持有，函数本身不记事——纯函数才能连拖两步就在 Node 里断言。
 * 每步只算"相邻两帧之差"，宿主把增量累加进 transform 即可；
 * 中途元素被别的来源移动过也不会像"起点 + 总位移"那样把那次移动吃掉。
 */
export function dragStep(
  anchor: DragAnchor,
  clientX: number,
  clientY: number,
  metrics: CanvasMetrics,
): { anchor: DragAnchor; delta: RelativeDelta } {
  return {
    anchor: { clientX, clientY },
    delta: screenDeltaToRelative(clientX - anchor.clientX, clientY - anchor.clientY, metrics),
  };
}
