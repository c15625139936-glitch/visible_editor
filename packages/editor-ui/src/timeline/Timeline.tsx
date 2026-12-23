/**
 * 三层轨道时间轴（T28-a）。
 *
 * 纵向按轨道分组：L1 场景轨一行横向排全部场景；L2 只在选中场景的区间内展开
 * （图层 / 音频 / 关键帧各占一行）；L3 全局轨只有一行——schema 没有文档级
 * 音频字段，不拿场景音频冒充。
 *
 * 横向按可视窗口虚拟化：`placeBlocks` 只返回窗口内的块，滚动只增删节点；
 * 块的位置是绝对毫秒换算，不随窗口漂移（左偏移漂移是滚动抖动的经典来源）。
 *
 * 明确不做（归 T29）：条块拖拽、分割、吸附、播放头拖动。播放头只按 `playheadMs`
 * 画一条线，位置由宿主给，本文件不持有 `t`。
 *
 * 音频条（TML-10b）：拖动 / 右缘裁 / 左缘裁都照元素那一套出意图，命令换算在
 * `intent-commands`（TML-10a 之后已真映射）；右键删除走 `onAudioRemove`。
 * 加音频仍不做——要先选素材，硬造 `src` 是伪造数据。
 *
 * 也刻意不接线 apps/editor：`EditorProvider` 固定渲染 scenes[0]、没有
 * `selectedSceneId`，接线必须先加那个状态，那是 T31 的场景联动，不属于本刀。
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent, ReactNode, UIEvent } from "react";
import type { Doc } from "@repo/schema";
import {
  DEFAULT_PX_PER_MS,
  FALLBACK_VIEWPORT_PX,
  MAX_VIEWPORT_PX,
  ROW_HEIGHT_PX,
  RULER_HEIGHT_PX,
  clampPxPerMs,
  MIN_BLOCK_WIDTH_PX,
  msToPx,
  pxToMs,
  rulerStepMs,
  timelineTotalMs,
  visibleWindow,
} from "./layout";
import { L1_ROW_KEY, L3_ROW_KEY, buildTracks, placeBlocks } from "./tracks";
import type { BlockKind, TimelineBlock, TimelineRow } from "./tracks";
import { applyDrag } from "./interaction";
import { marqueeHitIds } from "./batch";
import type { MarqueeRect } from "./batch";
import type { BlockMoveIntent, BlockSplitIntent, DragResult } from "./interaction";
import { collectSnapPoints, splitTimingAt } from "./snap";
import type { DragMode } from "./snap";
import type { AnimatableProperty } from "@repo/schema";
import type { AudioRemoveTarget, KeyframeAddTarget, KeyframeRemoveTarget } from "./intent-commands";

export interface TimelineProps {
  readonly doc: Doc;
  /** 当前选中的场景 id：L2 只在它的区间内展开 */
  readonly selectedSceneId: string;
  /** 横向倍率（毫秒→像素）；缺省 0.08，非法值退缺省 */
  readonly pxPerMs?: number | undefined;
  /** 视口宽度兜底；实测得到 clientWidth 时以实测为准（SSR / 测试靠这个） */
  readonly viewportPx?: number | undefined;
  /** 播放头的作品绝对毫秒；null/省略不画。位置由宿主给，本组件不改它 */
  readonly playheadMs?: number | null | undefined;
  /** 拖动 ruler 时回传作品毫秒；不传则 ruler 只读（播放页复用不受影响） */
  readonly onSeekMs?: ((ms: number) => void) | undefined;
  /** 点 L1 场景条块时回调场景 id；不给回调则条块不可点 */
  readonly onSelectScene?: ((sceneId: string) => void) | undefined;
  /** 条块拖拽松手时抛出意图；不给回调则块不可拖（T29 只出意图，落库归 T26） */
  readonly onBlockMove?: ((intent: BlockMoveIntent) => void) | undefined;
  /** 条块双击一分为二时抛出意图；不给回调则不可分割 */
  readonly onBlockSplit?: ((intent: BlockSplitIntent) => void) | undefined;
  /** 双击元素块加关键帧；不给回调则双击仍走分割 */
  readonly onKeyframeAdd?: ((target: KeyframeAddTarget) => void) | undefined;
  /** 右键关键帧块删帧；不给回调则右键为浏览器默认行为 */
  readonly onKeyframeRemove?: ((target: KeyframeRemoveTarget) => void) | undefined;
  /** 单击关键帧圆点选中该帧（L4-c）；不给回调则单击仍是空操作 */
  readonly onKeyframeSelect?: ((target: KeyframeRemoveTarget) => void) | undefined;
  /** 右键音频条删除（TML-10b）；不给回调则右键为浏览器默认行为 */
  readonly onAudioRemove?: ((target: AudioRemoveTarget) => void) | undefined;
  /** 单击音频条选中它（TML-10b2 右栏改属性）；不给回调则单击仍是空操作 */
  readonly onAudioSelect?: ((target: AudioRemoveTarget) => void) | undefined;
  /**
   * 条块多选（`T-09`）：受控的选中集合（块 id，即 `element` 块用元素 id）。
   * 不传则组件内部自管（自己框选、自己显示），宿主拿不到。
   */
  readonly selectedBlockIds?: readonly string[] | undefined;
  /** 框选结果变化时回传；不给回调则内部自管 */
  readonly onBlockSelectionChange?: ((ids: readonly string[]) => void) | undefined;
}

const LANE_COLUMN_PX = 120;
const BLOCK_HEIGHT_PX = 16;
const LABEL_MIN_WIDTH_PX = 36;
const TRIM_HANDLE_PX = 5;
const TRIM_MIN_BLOCK_PX = 14;
const MIN_SCENE_MS = 100;

const TRIM_HANDLE_STYLE: CSSProperties = {
  position: "absolute",
  top: 0,
  bottom: 0,
  width: TRIM_HANDLE_PX,
  cursor: "ew-resize",
  backgroundColor: "rgba(255, 255, 255, 0.35)",
};

const SNAP_LINE_STYLE: CSSProperties = {
  position: "absolute",
  top: 0,
  bottom: 0,
  width: 1,
  backgroundColor: "var(--color-accent)",
  opacity: 0.55,
  pointerEvents: "none",
};

interface DragState {
  readonly block: TimelineBlock;
  readonly mode: DragMode;
  readonly pointerId: number;
  readonly originX: number;
  readonly originStartMs: number;
  readonly originDurationMs: number;
  readonly sceneStartMs: number;
  readonly sceneDurationMs: number;
  readonly snapPoints: readonly number[];
}

interface DragPreview extends DragResult {
  readonly blockId: string;
}

const ROOT_STYLE: CSSProperties = {
  display: "grid",
  gridTemplateColumns: `${String(LANE_COLUMN_PX)}px minmax(0, 1fr)`,
  width: "100%",
  height: "100%",
  minWidth: 0,
  boxSizing: "border-box",
  borderTop: "var(--border-width) solid var(--color-border)",
  backgroundColor: "var(--color-bg-surface)",
  color: "var(--color-text)",
  fontFamily: "var(--font-family-ui)",
  fontSize: "var(--font-size-sm)",
  overflow: "hidden",
};

const LANE_COLUMN_STYLE: CSSProperties = {
  position: "relative",
  minWidth: 0,
  overflow: "hidden",
  borderRight: "var(--border-width) solid var(--color-border)",
};

const LANE_LABEL_STYLE: CSSProperties = {
  position: "absolute",
  left: 0,
  right: 0,
  height: ROW_HEIGHT_PX,
  // 图标与文字一行：图标固定 12px 不缩，文字省略号吃掉多余宽度
  display: "flex",
  alignItems: "center",
  gap: "var(--space-2)",
  lineHeight: `${String(ROW_HEIGHT_PX)}px`,
  padding: "0 var(--space-2)",
  boxSizing: "border-box",
  whiteSpace: "nowrap",
  overflow: "hidden",
  textOverflow: "ellipsis",
  color: "var(--color-text-muted)",
};

const SCROLLER_STYLE: CSSProperties = { minWidth: 0, overflowX: "auto", overflowY: "hidden" };

const RULER_STYLE: CSSProperties = {
  position: "absolute",
  left: 0,
  right: 0,
  top: 0,
  height: RULER_HEIGHT_PX,
  borderBottom: "var(--border-width) solid var(--color-border)",
  pointerEvents: "none",
};

const TICK_STYLE: CSSProperties = {
  position: "absolute",
  top: 0,
  height: RULER_HEIGHT_PX,
  paddingLeft: "var(--space-1)",
  lineHeight: `${String(RULER_HEIGHT_PX)}px`,
  color: "var(--color-text-muted)",
  whiteSpace: "nowrap",
};

const PLAYHEAD_STYLE: CSSProperties = {
  position: "absolute",
  top: 0,
  bottom: 0,
  width: 1,
  backgroundColor: "var(--color-accent)",
  pointerEvents: "none",
};

const BLOCK_BASE_STYLE: CSSProperties = {
  position: "absolute",
  height: BLOCK_HEIGHT_PX,
  padding: "0 var(--space-1)",
  boxSizing: "border-box",
  borderRadius: "var(--radius-sm)",
  lineHeight: `${String(BLOCK_HEIGHT_PX)}px`,
  fontSize: "var(--font-size-sm)",
  whiteSpace: "nowrap",
  overflow: "hidden",
  cursor: "default",
};

/** 四种块的气质：场景=主色可按、元素=弱底、音频=禁用底、关键帧=实心圆点无字 */
function toneOf(kind: BlockKind): CSSProperties {
  if (kind === "scene") {
    return {
      backgroundColor: "var(--color-accent)",
      color: "var(--color-accent-contrast)",
      cursor: "pointer",
    };
  }
  if (kind === "audio") {
    return { backgroundColor: "var(--color-bg-disabled)", color: "var(--color-text)" };
  }
  if (kind === "keyframe") {
    return {
      backgroundColor: "var(--color-border-strong)",
      color: "transparent",
      borderRadius: "var(--radius-full)",
    };
  }
  // 元素块不是"禁用态"，别借 --color-bg-disabled：那在深色下与轨道底只差一点，
  // 整条轨道看上去是空的。元素块用控件底 + 正常文字色。
  return { backgroundColor: "var(--color-bg-control)", color: "var(--color-text)" };
}

/**
 * 轨道头图标（M7）。
 *
 * 用内联 SVG 而不是 emoji 或图标库：emoji 在不同系统里字形不一致（同一行在 macOS 与
 * Windows 上宽窄不同，会把 120px 的轨道头撑歪），图标库为四个图形加一个依赖不值。
 * 一律 `currentColor` + `aria-hidden`：颜色跟文字走，读屏跳过（标签文字本来就在旁边）。
 */
type LaneIconKind = "scene" | "element" | "keyframe" | "audio" | "global";

function laneIconKind(row: TimelineRow): LaneIconKind {
  if (row.key === L1_ROW_KEY) return "scene";
  if (row.key === L3_ROW_KEY) return "global";
  if (row.keyframeProperty !== undefined) return "keyframe";
  if (row.key.startsWith("L2:audio:")) return "audio";
  return "element";
}

const LANE_ICON_PATH: Record<LaneIconKind, string> = {
  // 胶片带：横向长条 + 两道分格（12px 下与"单方块"一眼能分开）
  scene: "M1.5 5h13v6h-13zM5 5v6M11 5v6",
  // 方块：一个元素
  element: "M3.5 3.5h9v9h-9z",
  // 菱形：关键帧
  keyframe: "M8 2.5 13.5 8 8 13.5 2.5 8z",
  // 声波：三根高低不同的竖线
  audio: "M3 6v4M8 3v10M13 5.5v5",
  // 同心方：文档级
  global: "M2 2h12v12H2zM5.5 5.5h5v5h-5z",
};

/**
 * 图标颜色跟时间轴块的色调走（`toneOf` 同源）：
 * 场景=accent、元素=正文、关键帧=强边框、音频与全局=弱文字。
 * 形状相近时颜色是第二道区分，而且和右面块的颜色对得上，读者不用记两套映射。
 */
const LANE_ICON_COLOR: Record<LaneIconKind, string> = {
  scene: "var(--color-accent)",
  element: "var(--color-text)",
  keyframe: "var(--color-border-strong)",
  audio: "var(--color-text-muted)",
  global: "var(--color-text-muted)",
};

function LaneIcon({ kind }: { readonly kind: LaneIconKind }): ReactNode {
  return (
    <svg
      data-role="timeline-lane-icon"
      data-icon={kind}
      aria-hidden="true"
      width={12}
      height={12}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.4}
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ flexShrink: 0, color: LANE_ICON_COLOR[kind] }}
    >
      <path d={LANE_ICON_PATH[kind]} />
    </svg>
  );
}

function rowTop(index: number): number {
  return RULER_HEIGHT_PX + index * ROW_HEIGHT_PX;
}

function formatTick(atMs: number): string {
  const seconds = atMs / 1000;
  return `${seconds % 1 === 0 ? String(seconds) : seconds.toFixed(1)}s`;
}

/** L1 场景块的重排拖动：只记位移，落点由映射层按块中心换算 */
interface SceneDragState {
  readonly blockId: string;
  readonly sceneId: string;
  readonly pointerId: number;
  readonly originX: number;
  readonly originStartMs: number;
  readonly durationMs: number;
  readonly deltaPx: number;
}
/** L1 场景块右缘改时长：与重排共用 blockId，但 delta 只作用于 duration */
interface SceneTrimState {
  readonly blockId: string;
  readonly sceneId: string;
  readonly pointerId: number;
  readonly originX: number;
  readonly originStartMs: number;
  readonly originDurationMs: number;
  readonly deltaPx: number;
}

/** 双击元素块 → 加帧目标：块左端就是 startMs，offsetX 直接换算成偏移毫秒 */
function keyframeAddTargetOf(
  block: TimelineBlock,
  offsetPx: number,
  pxPerMs: number,
): KeyframeAddTarget | null {
  if (block.kind !== "element") return null;
  if (block.sceneId === undefined || block.elementId === undefined) return null;
  const ratio = pxPerMs <= 0 ? DEFAULT_PX_PER_MS : pxPerMs;
  const safeOffset = Number.isFinite(offsetPx) ? Math.max(0, offsetPx) : 0;
  const atMs = Math.min(block.endMs, Math.round(block.startMs + safeOffset / ratio));
  return { sceneId: block.sceneId, elementId: block.elementId, atMs };
}

/** 右键关键帧块 → 删帧目标：块的 startMs 就是该帧的绝对时刻 */
function keyframeRemoveTargetOf(block: TimelineBlock): KeyframeRemoveTarget | null {
  if (block.kind !== "keyframe") return null;
  if (block.sceneId === undefined || block.elementId === undefined) return null;
  if (block.property === undefined) return null;
  return {
    sceneId: block.sceneId,
    elementId: block.elementId,
    property: block.property as AnimatableProperty,
    atMs: block.startMs,
  };
}


/** 行级加帧：关键帧行自带属性，双击空白处即可定位时刻（offsetX 相对内容左端） */
function keyframeAddTargetFromRow(
  row: TimelineRow,
  offsetPx: number,
  pxPerMs: number,
): KeyframeAddTarget | null {
  if (row.keyframeProperty === undefined) return null;
  if (row.sceneId === undefined || row.elementId === undefined) return null;
  const ratio = pxPerMs <= 0 ? DEFAULT_PX_PER_MS : pxPerMs;
  const safeOffset = Number.isFinite(offsetPx) ? Math.max(0, offsetPx) : 0;
  return {
    sceneId: row.sceneId,
    elementId: row.elementId,
    atMs: Math.round(safeOffset / ratio),
    property: row.keyframeProperty,
  };
}


export function Timeline(props: TimelineProps): ReactNode {
  const {
    doc,
    selectedSceneId,
    onSelectScene,
    onBlockMove,
    onBlockSplit,
    onKeyframeAdd,
    onKeyframeRemove,
    onAudioRemove,
    onAudioSelect,
  } = props;
  const pxPerMs = clampPxPerMs(props.pxPerMs ?? DEFAULT_PX_PER_MS);

  const tracks = useMemo(() => buildTracks(doc, selectedSceneId), [doc, selectedSceneId]);
  const totalMs = useMemo(() => timelineTotalMs(doc.scenes), [doc.scenes]);
  const rowIndex = useMemo(() => {
    const map = new Map<string, number>();
    tracks.rows.forEach((row, index) => {
      map.set(row.key, index);
    });
    return map;
  }, [tracks.rows]);

  const [scrollLeftPx, setScrollLeftPx] = useState(0);
  const [measuredPx, setMeasuredPx] = useState(0);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);

  /**
   * 条块多选（`T-09`）。两种模式：
   * - 宿主给了 `selectedBlockIds`：受控，选中集合在宿主（方框工具条要用它发批量命令）；
   * - 没给：内部自管，只为"能看到框选结果"，不影响任何既有行为。
   *
   * 框选只在**元素块**上生效（`kind === "element"`）：批量平移/对齐改的是
   * `element.timing`，把场景块、音频块混进同一个选中集合，命中后没命令可发，
   * 用户只会觉得"选上了但什么都没动"。
   */
  const [internalSelected, setInternalSelected] = useState<readonly string[]>([]);
  const selectedIds = props.selectedBlockIds ?? internalSelected;
  const selectedSet = new Set(selectedIds);
  const [marquee, setMarquee] = useState<{ startX: number; startY: number; x: number; y: number } | null>(null);

  const applySelection = (ids: readonly string[]): void => {
    if (props.onBlockSelectionChange === undefined) setInternalSelected(ids);
    else props.onBlockSelectionChange(ids);
  };

  useEffect(() => {
    const el = scrollerRef.current;
    if (el === null) return;
    const measure = (): void => {
      const width = el.clientWidth;
      setMeasuredPx(width > 0 ? Math.min(width, MAX_VIEWPORT_PX) : 0);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  }, []);

  const viewportPx = measuredPx > 0 ? measuredPx : (props.viewportPx ?? FALLBACK_VIEWPORT_PX);
  const window = visibleWindow(scrollLeftPx, viewportPx, pxPerMs);
  const placed = placeBlocks(tracks.blocks, window, pxPerMs);
  // L1 与 L3 是固定轨：没有块也要占一行，否则全局轨在 schema 补齐前永远不可见
  const visibleRowKeys = new Set<string>([L1_ROW_KEY, L3_ROW_KEY]);
  for (const entry of placed) visibleRowKeys.add(entry.block.rowKey);

  const stepMs = rulerStepMs(pxPerMs);
  const ticks: number[] = [];
  for (
    let atMs = Math.floor(window.startMs / stepMs) * stepMs;
    atMs <= window.endMs;
    atMs += stepMs
  ) {
    if (atMs >= 0) ticks.push(atMs);
  }

  const playheadMs = props.playheadMs ?? null;
  const playheadLeftPx =
    playheadMs === null || playheadMs < 0 || playheadMs > totalMs
      ? null
      : msToPx(playheadMs, pxPerMs);

  const handleScroll = (event: UIEvent<HTMLDivElement>): void => {
    setScrollLeftPx(event.currentTarget.scrollLeft);
  };

  const handleBlockClick = (block: TimelineBlock): void => {
    if (block.kind !== "scene") return;
    if (block.sceneId === undefined) return;
    onSelectScene?.(block.sceneId);
  };

  const [drag, setDrag] = useState<DragState | null>(null);
  const [sceneDrag, setSceneDrag] = useState<SceneDragState | null>(null);
  const [sceneTrim, setSceneTrim] = useState<SceneTrimState | null>(null);
  const [dragPreview, setDragPreview] = useState<DragPreview | null>(null);
  const dragResultRef = useRef<DragPreview | null>(null);

  const sceneBounds = (block: TimelineBlock): { startMs: number; durationMs: number } | null => {
    if (block.sceneId === undefined || block.sceneStartMs === undefined) return null;
    const scene = doc.scenes.find((item) => item.id === block.sceneId);
    if (scene === undefined) return null;
    return { startMs: block.sceneStartMs, durationMs: scene.duration };
  };

  const beginDrag = (
    event: ReactPointerEvent<HTMLElement>,
    block: TimelineBlock,
    mode: DragMode,
  ): void => {
    if (onBlockMove === undefined) return;
    const bounds = sceneBounds(block);
    if (bounds === null) return;
    event.preventDefault();
    event.stopPropagation();
    const blockElement = event.currentTarget.closest('[data-role="timeline-block"]');
    if (blockElement instanceof HTMLElement) {
      blockElement.setPointerCapture(event.pointerId);
    }
    setDrag({
      block,
      mode,
      pointerId: event.pointerId,
      originX: event.clientX,
      originStartMs: block.startMs,
      originDurationMs: block.endMs - block.startMs,
      sceneStartMs: bounds.startMs,
      sceneDurationMs: bounds.durationMs,
      snapPoints: collectSnapPoints(doc, selectedSceneId, block.id),
    });
  };

  const updateDrag = (event: ReactPointerEvent<HTMLElement>): void => {
    if (drag === null) return;
    if (event.pointerId !== drag.pointerId) return;
    const result = applyDrag(
      {
        mode: drag.mode,
        startMs: drag.originStartMs,
        durationMs: drag.originDurationMs,
        sceneStartMs: drag.sceneStartMs,
        sceneDurationMs: drag.sceneDurationMs,
      },
      event.clientX - drag.originX,
      pxPerMs,
      drag.snapPoints,
    );
    const preview: DragPreview = { blockId: drag.block.id, ...result };
    dragResultRef.current = preview;
    setDragPreview(preview);
  };

  const finishDrag = (event: ReactPointerEvent<HTMLElement>): void => {
    if (drag === null) return;
    if (event.pointerId !== drag.pointerId) return;
    const preview = dragResultRef.current;
    const block = drag.block;
    const mode = drag.mode;
    const originStartMs = drag.originStartMs;
    const originDurationMs = drag.originDurationMs;
    setDrag(null);
    dragResultRef.current = null;
    setDragPreview(null);
    if (preview === null) return;
    if (preview.startMs === originStartMs && preview.durationMs === originDurationMs) return;
    if (block.sceneId === undefined) return;
    onBlockMove?.({
      blockId: block.id,
      kind: block.kind,
      sceneId: block.sceneId,
      elementId: block.elementId,
      audioId: block.audioId,
      keyframeIndex: block.keyframeIndex,
      property: block.property,
      mode,
      startMs: preview.startMs,
      durationMs: preview.durationMs,
      snappedToMs: preview.snappedToMs,
    });
  };

  const cancelDrag = (): void => {
    setDrag(null);
    dragResultRef.current = null;
    setDragPreview(null);
  };

  /**
   * L1 场景块的拖拽独立于 beginDrag：场景块拖的是顺序，不是时长。
   * 复用 applyDrag 会被 clampTiming 与吸附把"想换到第 2 位"吸成"原地不动"。
   */
  const beginSceneDrag = (event: ReactPointerEvent<HTMLElement>, block: TimelineBlock): void => {
    if (onBlockMove === undefined) return;
    if (block.sceneId === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    const blockElement = event.currentTarget.closest('[data-role="timeline-block"]');
    if (blockElement instanceof HTMLElement) {
      blockElement.setPointerCapture(event.pointerId);
    }
    setSceneDrag({
      blockId: block.id,
      sceneId: block.sceneId,
      pointerId: event.pointerId,
      originX: event.clientX,
      originStartMs: block.startMs,
      durationMs: block.endMs - block.startMs,
      deltaPx: 0,
    });
  };

  const updateSceneDrag = (event: ReactPointerEvent<HTMLElement>): void => {
    setSceneDrag((prev) => {
      if (prev === null || event.pointerId !== prev.pointerId) return prev;
      const deltaPx = Math.round(event.clientX - prev.originX);
      return deltaPx === prev.deltaPx ? prev : { ...prev, deltaPx };
    });
  };

  const finishSceneDrag = (event: ReactPointerEvent<HTMLElement>): void => {
    if (sceneDrag === null || event.pointerId !== sceneDrag.pointerId) return;
    const dragged = sceneDrag;
    setSceneDrag(null);
    if (dragged.deltaPx === 0) return;
    // 不能用 pxToMs：它把负数夹成 0，位移的符号必须保留
    const startMs = Math.round(dragged.originStartMs + dragged.deltaPx / pxPerMs);
    onBlockMove?.({
      blockId: dragged.blockId,
      kind: "scene",
      sceneId: dragged.sceneId,
      mode: "move",
      startMs,
      durationMs: dragged.durationMs,
      snappedToMs: null,
    });
  };

  const cancelSceneDrag = (): void => {
    setSceneDrag(null);
  };

  /**
   * 场景块的右缘 trim 也独立于 beginDrag：clampTiming 会把"想拉长"夹回场景原长。
   * pointerup 会落在块本体（手柄 pointerdown 时把 capture 给块），所以收尾挂在块事件上。
   */
  const beginSceneTrim = (event: ReactPointerEvent<HTMLElement>, block: TimelineBlock): void => {
    if (onBlockMove === undefined) return;
    if (block.sceneId === undefined) return;
    const bounds = sceneBounds(block);
    if (bounds === null) return;
    event.preventDefault();
    event.stopPropagation();
    const blockElement = event.currentTarget.closest('[data-role="timeline-block"]');
    if (blockElement instanceof HTMLElement) {
      blockElement.setPointerCapture(event.pointerId);
    }
    setSceneTrim({
      blockId: block.id,
      sceneId: block.sceneId,
      pointerId: event.pointerId,
      originX: event.clientX,
      originStartMs: bounds.startMs,
      originDurationMs: bounds.durationMs,
      deltaPx: 0,
    });
  };

  const updateSceneTrim = (event: ReactPointerEvent<HTMLElement>): void => {
    setSceneTrim((prev) => {
      if (prev === null || event.pointerId !== prev.pointerId) return prev;
      const deltaPx = Math.round(event.clientX - prev.originX);
      return deltaPx === prev.deltaPx ? prev : { ...prev, deltaPx };
    });
  };

  const finishSceneTrim = (event: ReactPointerEvent<HTMLElement>): void => {
    if (sceneTrim === null || event.pointerId !== sceneTrim.pointerId) return;
    const trimmed = sceneTrim;
    setSceneTrim(null);
    if (trimmed.deltaPx === 0) return;
    // 不用 pxToMs：它把负数夹成 0，缩短方向的位移必须保留符号
    const durationMs = Math.max(
      MIN_SCENE_MS,
      Math.round(trimmed.originDurationMs + trimmed.deltaPx / pxPerMs),
    );
    onBlockMove?.({
      blockId: trimmed.blockId,
      kind: "scene",
      sceneId: trimmed.sceneId,
      mode: "trim-end",
      startMs: trimmed.originStartMs,
      durationMs,
      snappedToMs: null,
    });
  };

  const cancelSceneTrim = (): void => {
    setSceneTrim(null);
  };

  const splitBlock = (event: ReactMouseEvent<HTMLElement>, block: TimelineBlock): void => {
    if (onBlockSplit === undefined) return;
    if (block.kind !== "element" && block.kind !== "audio") return;
    const bounds = sceneBounds(block);
    if (bounds === null || block.sceneId === undefined) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const relativeMs = pxToMs(event.clientX - rect.left, pxPerMs);
    const pairs = splitTimingAt(
      { startMs: block.startMs - bounds.startMs, durationMs: block.endMs - block.startMs },
      block.startMs + relativeMs - bounds.startMs,
    );
    if (pairs === null) return;
    const [head, tail] = pairs;
    onBlockSplit?.({
      blockId: block.id,
      kind: block.kind,
      sceneId: block.sceneId,
      elementId: block.elementId,
      audioId: block.audioId,
      head,
      tail,
    });
  };

  /** 内容坐标系里的指针位置（只跟滚动容器内部坐标有关，与页面滚动无关） */
  const contentPoint = (event: ReactPointerEvent<HTMLDivElement>): { x: number; y: number } => {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };

  /** 参与框选的矩形：只有元素块有批量命令可发 */
  const marqueeCandidates = (): { id: string; leftPx: number; widthPx: number; topPx: number; heightPx: number }[] =>
    placed
      .filter((entry) => entry.block.kind === "element")
      .map((entry) => ({
        id: entry.block.id,
        leftPx: entry.leftPx,
        widthPx: entry.widthPx,
        topPx: rowTop(rowIndex.get(entry.block.rowKey) ?? 0) + (ROW_HEIGHT_PX - BLOCK_HEIGHT_PX) / 2,
        heightPx: BLOCK_HEIGHT_PX,
      }));

  const hitsOf = (rect: MarqueeRect): string[] => marqueeHitIds(marqueeCandidates(), rect);

  return (
    <footer data-role="timeline" style={ROOT_STYLE}>
      <div data-role="timeline-lanes" style={LANE_COLUMN_STYLE}>
        {tracks.rows
          .filter((row) => visibleRowKeys.has(row.key))
          .map((row) => (
            <div
              key={row.key}
              data-role="timeline-lane"
              data-lane={row.lane}
              style={{ ...LANE_LABEL_STYLE, top: rowTop(rowIndex.get(row.key) ?? 0) }}
              title={row.label}
            >
              <LaneIcon kind={laneIconKind(row)} />
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {row.label}
              </span>
            </div>
          ))}
      </div>
      <div
        ref={scrollerRef}
        data-role="timeline-scroller"
        style={SCROLLER_STYLE}
        onScroll={handleScroll}
      >
        <div
          ref={contentRef}
          data-role="timeline-content"
          data-marquee-active={marquee === null ? undefined : "true"}
          style={{
            position: "relative",
            width: Math.max(msToPx(totalMs, pxPerMs), viewportPx),
            height: rowTop(tracks.rows.length),
          }}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            const target = event.target as HTMLElement;
            // 条块与刻度尺各自有指针语义（拖块 / 拖播放头），框选只从空白处开始
            if (target.closest('[data-role="timeline-block"]') !== null) return;
            if (target.closest('[data-role="timeline-ruler"]') !== null) return;
            const point = contentPoint(event);
            event.currentTarget.setPointerCapture(event.pointerId);
            setMarquee({ startX: point.x, startY: point.y, x: point.x, y: point.y });
            applySelection([]);
          }}
          onPointerMove={(event) => {
            if (marquee === null) return;
            const point = contentPoint(event);
            const rect: MarqueeRect = {
              leftPx: marquee.startX,
              topPx: marquee.startY,
              rightPx: point.x,
              bottomPx: point.y,
            };
            setMarquee({ startX: marquee.startX, startY: marquee.startY, x: point.x, y: point.y });
            // 边拖边更新：用户要知道"这一下圈到了哪几个"
            applySelection(hitsOf(rect));
          }}
          onPointerUp={(event) => {
            if (marquee === null) return;
            const point = contentPoint(event);
            applySelection(
              hitsOf({
                leftPx: marquee.startX,
                topPx: marquee.startY,
                rightPx: point.x,
                bottomPx: point.y,
              }),
            );
            setMarquee(null);
            if (event.currentTarget.hasPointerCapture(event.pointerId)) {
              event.currentTarget.releasePointerCapture(event.pointerId);
            }
          }}
          onPointerCancel={() => {
            setMarquee(null);
          }}
        >
          <div
            data-role="timeline-ruler"
            style={{ ...RULER_STYLE, pointerEvents: "auto" }}
            onPointerDown={(event) => {
              if (props.onSeekMs === undefined) return;
              event.currentTarget.setPointerCapture(event.pointerId);
              const rect = event.currentTarget.getBoundingClientRect();
              props.onSeekMs(pxToMs(Math.max(0, event.clientX - rect.left), pxPerMs));
            }}
            onPointerMove={(event) => {
              if (props.onSeekMs === undefined || event.buttons !== 1) return;
              const rect = event.currentTarget.getBoundingClientRect();
              props.onSeekMs(pxToMs(Math.max(0, event.clientX - rect.left), pxPerMs));
            }}
          >
            {ticks.map((atMs) => (
              <span
                key={atMs}
                data-role="timeline-tick"
                style={{ ...TICK_STYLE, left: msToPx(atMs, pxPerMs) }}
              >
                {formatTick(atMs)}
              </span>
            ))}
          </div>
          {tracks.rows
            .filter((row) => visibleRowKeys.has(row.key))
            .map((row) => {
              const index = rowIndex.get(row.key) ?? 0;
              return (
                <div
                  key={`row:${row.key}`}
                  data-role="timeline-row"
                  data-row-kind={row.keyframeProperty === undefined ? "plain" : "keyframe"}
                  data-keyframe-property={row.keyframeProperty}
                  data-element-id={row.elementId}
                  style={{
                    position: "absolute",
                    left: 0,
                    width: "100%",
                    height: ROW_HEIGHT_PX,
                    top: rowTop(index),
                  }}
                  onDoubleClick={(event) => {
                    const target = keyframeAddTargetFromRow(row, event.nativeEvent.offsetX, pxPerMs);
                    if (target === null || onKeyframeAdd === undefined) return;
                    onKeyframeAdd(target);
                  }}
                />
              );
            })}

          {placed.map((entry) => {
            const index = rowIndex.get(entry.block.rowKey) ?? 0;
            const preview =
              dragPreview !== null && dragPreview.blockId === entry.block.id ? dragPreview : null;
            const sceneShiftPx =
              sceneDrag !== null && sceneDrag.blockId === entry.block.id ? sceneDrag.deltaPx : 0;
            /*
             * 整组拖动预览（M6）：拖的是选中集合里的元素块时，同组其余元素块跟着挪同样多的像素。
             * 只在预览层做偏移——松手后真值由宿主按同一 delta 发命令（`planShiftTiming` 逐块夹紧），
             * 所以预览里不会出现"某块先撞墙停住"的分歧：那一步由真值负责。
             */
            const groupFollowPx =
              drag !== null &&
              dragPreview !== null &&
              drag.mode === "move" &&
              drag.block.kind === "element" &&
              entry.block.kind === "element" &&
              entry.block.id !== drag.block.id &&
              selectedSet.has(drag.block.id) &&
              selectedSet.has(entry.block.id)
                ? Math.round(msToPx(dragPreview.startMs - drag.originStartMs, pxPerMs))
                : 0;
            const leftPx =
              (preview === null
                ? entry.leftPx + sceneShiftPx
                : Math.round(msToPx(preview.startMs, pxPerMs))) + groupFollowPx;
            const widthPx =
              preview === null
                ? entry.widthPx
                : Math.max(MIN_BLOCK_WIDTH_PX, Math.round(msToPx(preview.durationMs, pxPerMs)));
            const tone = toneOf(entry.block.kind);
            const draggable =
              onBlockMove !== undefined &&
              entry.block.kind !== "scene" &&
              entry.block.sceneId !== undefined;
            const sceneDraggable =
              onBlockMove !== undefined &&
              entry.block.kind === "scene" &&
              entry.block.sceneId !== undefined;
            return (
              <div
                key={entry.block.id}
                data-role="timeline-block"
                data-kind={entry.block.kind}
                data-lane={entry.block.lane}
                data-audio-id={entry.block.audioId}
                data-selected={selectedSet.has(entry.block.id) ? "true" : undefined}
                title={entry.block.label}
                onClick={() => {
                  // TML-10b2：音频块单击 → 右栏属性（先于场景选中，音频不属于任何元素）
                  if (
                    entry.block.kind === "audio" &&
                    entry.block.audioId !== undefined &&
                    entry.block.sceneId !== undefined &&
                    onAudioSelect !== undefined
                  ) {
                    onAudioSelect({ sceneId: entry.block.sceneId, audioId: entry.block.audioId });
                    return;
                  }
                  // 点到没被框中的块 = 放弃框选（否则选中集合会一直挂着，看不懂它是哪来的）
                  if (entry.block.kind === "element" && !selectedSet.has(entry.block.id)) {
                    applySelection([]);
                  }
                  const picked = keyframeRemoveTargetOf(entry.block);
                  if (picked !== null && props.onKeyframeSelect !== undefined) {
                    props.onKeyframeSelect(picked);
                    return;
                  }
                  handleBlockClick(entry.block);
                }}
                onDoubleClick={(event) => {
                  const target = keyframeAddTargetOf(entry.block, event.nativeEvent.offsetX, pxPerMs);
                  if (target !== null && onKeyframeAdd !== undefined) {
                    onKeyframeAdd(target);
                    return;
                  }
                  splitBlock(event, entry.block);
                }}
                onContextMenu={(event) => {
                  const keyframeTarget = keyframeRemoveTargetOf(entry.block);
                  if (keyframeTarget !== null && onKeyframeRemove !== undefined) {
                    event.preventDefault();
                    onKeyframeRemove(keyframeTarget);
                    return;
                  }
                  // TML-10b：音频条右键删除。关键帧那一路优先，因为关键帧块永远不带 audioId
                  if (
                    entry.block.kind === "audio" &&
                    entry.block.audioId !== undefined &&
                    entry.block.sceneId !== undefined &&
                    onAudioRemove !== undefined
                  ) {
                    event.preventDefault();
                    onAudioRemove({ sceneId: entry.block.sceneId, audioId: entry.block.audioId });
                  }
                }}
                onPointerDown={
                  sceneDraggable
                    ? (event) => {
                        beginSceneDrag(event, entry.block);
                      }
                    : draggable
                      ? (event) => {
                          beginDrag(event, entry.block, "move");
                        }
                      : undefined
                }
                onPointerMove={
                  sceneTrim !== null
                    ? updateSceneTrim
                    : sceneDraggable
                      ? updateSceneDrag
                      : draggable
                        ? updateDrag
                        : undefined
                }
                onPointerUp={
                  sceneTrim !== null
                    ? finishSceneTrim
                    : sceneDraggable
                      ? finishSceneDrag
                      : draggable
                        ? finishDrag
                        : undefined
                }
                onPointerCancel={
                  sceneTrim !== null
                    ? cancelSceneTrim
                    : sceneDraggable
                      ? cancelSceneDrag
                      : draggable
                        ? cancelDrag
                        : undefined
                }
                style={{
                  ...BLOCK_BASE_STYLE,
                  ...tone,
                  left: leftPx,
                  top: rowTop(index) + (ROW_HEIGHT_PX - BLOCK_HEIGHT_PX) / 2,
                  width: widthPx,
                  cursor: draggable || sceneDraggable ? "grab" : tone.cursor,
                  touchAction: draggable || sceneDraggable ? "none" : undefined,
                  ...(selectedSet.has(entry.block.id)
                    ? { outline: "2px solid var(--color-accent)", outlineOffset: "-2px" }
                    : {}),
                }}
              >
                {widthPx >= LABEL_MIN_WIDTH_PX ? entry.block.label : null}
                {sceneDraggable && widthPx >= TRIM_MIN_BLOCK_PX ? (
                  <span
                    data-role="timeline-trim"
                    data-edge="end"
                    style={{ ...TRIM_HANDLE_STYLE, right: 0 }}
                    onPointerDown={(event) => {
                      beginSceneTrim(event, entry.block);
                    }}
                  />
                ) : null}
                {draggable && widthPx >= TRIM_MIN_BLOCK_PX ? (
                  <>
                    <span
                      data-role="timeline-trim"
                      data-edge="start"
                      style={{ ...TRIM_HANDLE_STYLE, left: 0 }}
                      onPointerDown={(event) => {
                        beginDrag(event, entry.block, "trim-start");
                      }}
                    />
                    <span
                      data-role="timeline-trim"
                      data-edge="end"
                      style={{ ...TRIM_HANDLE_STYLE, right: 0 }}
                      onPointerDown={(event) => {
                        beginDrag(event, entry.block, "trim-end");
                      }}
                    />
                  </>
                ) : null}
              </div>
            );
          })}
          {marquee === null ? null : (
            <div
              data-role="timeline-marquee"
              style={{
                position: "absolute",
                left: Math.min(marquee.startX, marquee.x),
                top: Math.min(marquee.startY, marquee.y),
                width: Math.abs(marquee.x - marquee.startX),
                height: Math.abs(marquee.y - marquee.startY),
                border: "1px dashed var(--color-accent)",
                backgroundColor: "rgba(37, 99, 235, 0.08)",
                pointerEvents: "none",
                zIndex: 6,
              }}
            />
          )}
          {dragPreview === null || dragPreview.snappedToMs === null ? null : (
            <div
              data-role="timeline-snap-line"
              style={{ ...SNAP_LINE_STYLE, left: msToPx(dragPreview.snappedToMs, pxPerMs) }}
            />
          )}
          {playheadLeftPx === null ? null : (
            <div
              data-role="timeline-playhead"
              style={{ ...PLAYHEAD_STYLE, left: playheadLeftPx }}
            />
          )}
        </div>
      </div>
    </footer>
  );
}
