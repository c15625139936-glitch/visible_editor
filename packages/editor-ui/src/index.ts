/**
 * @repo/editor-ui 对外入口。
 *
 * 目前对外的是面板生成层（X08，纯数据）、画布视口（T18，受控组件）
 * 与元素交互层（T19，绘制委托 `<SceneRenderer>`）。`<Inspector />` 等宿主组件
 * 在 T20 落地后再往这里加，依赖方向仍是 `ui ← editor-ui ← apps/editor`（01 第 3 节）。
 *
 * 值读写刻意不重新导出：`getFieldValue` / `setFieldValue` 已由 `@repo/element-spec`
 * 提供（X04），面板 key 直接喂给那一对函数；在这里起别名会多出第三个名字。
 */
export {
  CONTROL_BINDINGS,
  GROUP_ORDER,
  buildPanelSpec,
  panelSpecOf,
  type ControlBinding,
  type PanelField,
  type PanelGroup,
  type PanelSpec,
} from "./inspector/panel-spec";
export {
  MAX_SCALE,
  MIN_SCALE,
  canvasToScreen,
  clampScale,
  fitScale,
  gridStep,
  screenToCanvas,
  zoomAt,
  type ViewportPoint,
  type ViewportTransform,
} from "./viewport/viewport-math";
export { Viewport, type ViewportProps } from "./viewport/Viewport";
export {
  beginDrag,
  clamp01,
  dragStep,
  screenDeltaToRelative,
  type CanvasMetrics,
  type DragAnchor,
  type RelativeDelta,
} from "./canvas/hit-test";
export { ElementLayer, type ElementLayerProps } from "./canvas/ElementLayer";
export { SelectionBox, type SelectionBoxProps } from "./canvas/SelectionBox";
