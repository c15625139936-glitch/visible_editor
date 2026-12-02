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
 * 文件末尾那三个 `pointer*` 函数是**拖动状态机**（T19 收尾，CHG-023 裁定）：
 * 把「选不选 / 起不起拖 / 记不记起始帧 / 发不发增量」收进纯函数，
 * 组件只剩 `useRef` 持状态 + 转发事件。这样 `locked` 那条拦截不必靠真 DOM，
 * 一串 pointerdown → pointermove → pointerup 在 Node 里就能跑完并数回调。
 * 状态机只在交互层内部用，不进 index：宿主需要的是 `<ElementLayer />`。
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

/* ------------------------------------------------------------------ *
 * 拖动状态机（T19 收尾：locked 只拦「改」，不拦「选」）
 * ------------------------------------------------------------------ */

/** 一次进行中的拖动：拖的是哪个元素 + 上一个采样点；`null` 表示当前没在拖 */
export interface DragState {
  id: string;
  anchor: DragAnchor;
}

/** 拖动状态的容器：组件里由 `useRef` 顶替，用例里一个普通对象就能串起整串手势 */
export interface DragBox {
  current: DragState | null;
}

/** pointerdown 命中时要交代的两件事：拖哪个元素、它锁没锁 */
export interface DragTarget {
  id: string;
  locked: boolean;
}

/** 指针采样点：React 的 `PointerEvent` 结构上就满足它，不必再包一层 */
export interface DragPointer {
  clientX: number;
  clientY: number;
}

/** 交互层宿主：增量换算的基准 + 两个回调（不给 `onTransformChange` 就等于不许拖） */
export interface PointerHost {
  metrics: CanvasMetrics;
  onSelect?: ((id: string) => void) | undefined;
  onTransformChange?: ((id: string, delta: RelativeDelta) => void) | undefined;
}

/**
 * pointerdown 命中一个元素：选中照做，起不起拖看两条硬条件。
 *
 * `locked` 是文档字段（schema 的 `baseFields`），不是一种 UI 偏好：面板不拦、
 * 宿主也不拦，所以只能在这里拦——否则用户拖一下锁定元素，坐标就被改并落盘，
 * 这条链上没有任何一环会报错。
 *
 * 拦截只到「不记起始帧」为止：`box.current` 停在 `null`，之后的 pointermove
 * 一次增量也发不出去。锁定不改选中、不画锁标、不动光标。
 */
export function pointerDownOnElement(
  host: PointerHost,
  box: DragBox,
  target: DragTarget,
  pointer: DragPointer,
): void {
  host.onSelect?.(target.id);
  // 先清掉上一次可能残留的拖动状态，再决定这次要不要重新起拖
  box.current = null;
  if (target.locked || host.onTransformChange === undefined) return;
  box.current = { id: target.id, anchor: beginDrag(pointer.clientX, pointer.clientY) };
}

/** pointermove：只有正在拖的元素才发增量，发完把采样点推到本帧 */
export function pointerMoveWithDrag(host: PointerHost, box: DragBox, pointer: DragPointer): void {
  const drag = box.current;
  const change = host.onTransformChange;
  if (drag === null || change === undefined) return;
  const step = dragStep(drag.anchor, pointer.clientX, pointer.clientY, host.metrics);
  box.current = { id: drag.id, anchor: step.anchor };
  change(drag.id, step.delta);
}

/** pointerup / pointercancel：拖动状态一律清空（不区分正常结束与中途取消） */
export function pointerUpFromDrag(box: DragBox): void {
  box.current = null;
}
