/**
 * @repo/editor-ui 对外入口。
 *
 * 目前对外的是面板生成层（X08，纯数据）、属性面板（T20）、画布视口（T18，受控组件）
 * 与元素交互层（T19，绘制委托 `<SceneRenderer>`）。依赖方向仍是
 * `ui ← editor-ui ← apps/editor`（01 第 3 节）。
 *
 * `FieldRow` 刻意不导出：宿主只要整块面板，单行的排布是包内细节，
 * 放出去就等于承诺一套行级 API（折叠与分区归 T30，届时形状可能再变）。
 * 值读写也刻意不重新导出：`getFieldValue` / `setFieldValue` 已由 `@repo/element-spec`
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
export { Inspector, type InspectorProps } from "./inspector/Inspector";
export type { PatchValue } from "./inspector/value";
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
export { GRID_MAJOR_PX, GRID_MINOR_PX } from "./viewport/viewport-math";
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

export {
  DEFAULT_PX_PER_MS,
  FALLBACK_VIEWPORT_PX,
  MAX_VIEWPORT_PX,
  MIN_BLOCK_WIDTH_PX,
  OVERSCAN_PX,
  ROW_HEIGHT_PX,
  RULER_HEIGHT_PX,
  TIMELINE_ZOOM,
  clampPxPerMs,
  msToPx,
  pxToMs,
  rulerStepMs,
  sceneStarts,
  timelineTotalMs,
  visibleWindow,
  type TimelineWindow,
} from "./timeline/layout";
export {
  L1_ROW_KEY,
  L3_LABEL,
  L3_ROW_KEY,
  buildTracks,
  placeBlocks,
  type BlockKind,
  type LaneId,
  type PlacedBlock,
  type TimelineBlock,
  type TimelineRow,
  type TrackSet,
} from "./timeline/tracks";
export { Timeline, type TimelineProps } from "./timeline/Timeline";
export {
  marqueeHitIds,
  planAlignTiming,
  planShiftTiming,
  type BatchPlan,
  type MarqueeCandidate,
  type MarqueeRect,
} from "./timeline/batch";
export {
  audioPatchCommand,
  audioRemoveCommand,
  audioTrimStartCommands,
  moveIntentToCommands,
  sceneStartOf,
  type IntentCommandResult,
} from "./timeline/intent-commands";
export type { AudioPatchTarget, AudioRemoveTarget } from "./timeline/intent-commands";
export {
  MIN_BLOCK_MS,
  SNAP_THRESHOLD_PX,
  clampTiming,
  collectSnapPoints,
  snapMs,
  splitTimingAt,
  type BlockTiming,
  type DragMode,
  type SnapResult,
} from "./timeline/snap";
export {
  applyDrag,
  timelineDeltaMs,
  type BlockMoveIntent,
  type BlockSplitIntent,
  type DragOrigin,
  type DragResult,
} from "./timeline/interaction";

export {
  keyframeAddCommand,
  keyframeRemoveCommand,
  keyframeSetValueCommand,
  readKeyframeValue,
} from "./timeline/intent-commands.ts";
export type {
  KeyframeSelection,
  KeyframeSetValueTarget,
} from "./timeline/intent-commands.ts";
export type { KeyframeAddTarget, KeyframeRemoveTarget } from "./timeline/intent-commands.ts";
export { keyframeSetEasingCommand, readKeyframeEasing } from "./timeline/intent-commands.ts";
export type { KeyframeSetEasingTarget } from "./timeline/intent-commands.ts";
export { CANVAS_CENTER_REL, snapMove } from "./canvas/snap.ts";
export type {
  SnapAxis,
  SnapGuides,
  SnapKind,
  SnapLine,
  SnapMoveResult,
  SnapGrid,
  SnapOptions,
  SnapRect,
  SnapSpacing,
} from "./canvas/snap.ts";
export {
  lockAspect,
  resizeRotatedRect,
  resizeRect,
  snapResizeEdges,
} from "./canvas/resize.ts";
export {
  composeCrop,
  cropFromCorners,
  FULL_CROP,
  FULL_PICK,
  isFullCrop,
  MIN_CROP,
  pickToPercent,
} from "./canvas/crop.ts";
export type { CropPick } from "./canvas/crop.ts";
export type { HandleAnchor, ResizeGuides, ResizeOptions, ResizeRect, ResizeResult, ResizeSnapOptions } from "./canvas/resize.ts";
export { angleFromCenter, normalizeDeg, rotationFromDrag, snapAngle, snapOrthogonal } from "./canvas/rotate.ts";

// 内置模板六套（T43-a）：数据 + 新建工厂；选择面板与新建入口归 T43-b。
export {
  TEMPLATES,
  TEMPLATE_IDS,
  newDocFromTemplate,
  templateById,
  type TemplateDefinition,
  type TemplateId,
} from "./templates/templates";
export { TemplateGallery, type TemplateGalleryProps } from "./templates/template-gallery";

export {
  VersionHistory,
  formatVersionTime,
  type VersionHistoryItem,
  type VersionHistoryProps,
} from "./history/version-history";

export {
  TrashPanel,
  formatTrashRemaining,
  type TrashPanelItem,
  type TrashPanelProps,
} from "./trash/trash-panel";
