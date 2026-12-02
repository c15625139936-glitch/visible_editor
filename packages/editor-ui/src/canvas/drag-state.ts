/**
 * 拖动状态机（T19 收尾，CHG-023 裁定；从 hit-test.ts 独立出来）。
 *
 * `hit-test.ts` 只管换算（屏幕 px → 相对值），这里管**决定**：一次 pointerdown
 * 该不该选中、该不该起拖、起始帧记不记、pointermove 发不发增量、pointerup 清不清。
 * 分成两个文件是因为它们的变化原因不同：换算口径由 CHG-013 钉死，
 * 而决定规则会随手势种类增加（缩放手柄 T24、点选取消 T20）。
 *
 * 依旧零 React、零 DOM：状态由调用方（组件的 `useRef`）持有，函数只吃参数、改 `box`。
 * 这样一串 pointerdown → pointermove → pointerup 能在 Node 里跑完并数回调次数，
 * `locked` 那条拦截不必靠真浏览器验证。
 *
 * 本文件只在交互层内部用，不进 index：宿主需要的是 `<ElementLayer />`。
 */
import {
  beginDrag,
  dragStep,
  type CanvasMetrics,
  type DragAnchor,
  type RelativeDelta,
} from "./hit-test";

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
  // 重新按下去就把上一次可能残留的拖动状态清掉，再决定这次要不要重新起拖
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
