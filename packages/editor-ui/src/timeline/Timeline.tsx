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
 * 也刻意不接线 apps/editor：`EditorProvider` 固定渲染 scenes[0]、没有
 * `selectedSceneId`，接线必须先加那个状态，那是 T31 的场景联动，不属于本刀。
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, ReactNode, UIEvent } from "react";
import type { Doc } from "@repo/schema";
import {
  DEFAULT_PX_PER_MS,
  FALLBACK_VIEWPORT_PX,
  MAX_VIEWPORT_PX,
  ROW_HEIGHT_PX,
  RULER_HEIGHT_PX,
  clampPxPerMs,
  msToPx,
  rulerStepMs,
  timelineTotalMs,
  visibleWindow,
} from "./layout";
import { L1_ROW_KEY, L3_ROW_KEY, buildTracks, placeBlocks } from "./tracks";
import type { BlockKind, TimelineBlock } from "./tracks";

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
  /** 点 L1 场景条块时回调场景 id；不给回调则条块不可点 */
  readonly onSelectScene?: ((sceneId: string) => void) | undefined;
}

const LANE_COLUMN_PX = 120;
const BLOCK_HEIGHT_PX = 16;
const LABEL_MIN_WIDTH_PX = 36;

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
  return { backgroundColor: "var(--color-bg-disabled)", color: "var(--color-text-muted)" };
}

function rowTop(index: number): number {
  return RULER_HEIGHT_PX + index * ROW_HEIGHT_PX;
}

function formatTick(atMs: number): string {
  const seconds = atMs / 1000;
  return `${seconds % 1 === 0 ? String(seconds) : seconds.toFixed(1)}s`;
}

export function Timeline(props: TimelineProps): ReactNode {
  const { doc, selectedSceneId, onSelectScene } = props;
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
              {row.label}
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
          data-role="timeline-content"
          style={{
            position: "relative",
            width: Math.max(msToPx(totalMs, pxPerMs), viewportPx),
            height: rowTop(tracks.rows.length),
          }}
        >
          <div data-role="timeline-ruler" style={RULER_STYLE}>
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
          {placed.map((entry) => {
            const index = rowIndex.get(entry.block.rowKey) ?? 0;
            return (
              <div
                key={entry.block.id}
                data-role="timeline-block"
                data-kind={entry.block.kind}
                data-lane={entry.block.lane}
                title={entry.block.label}
                onClick={() => {
                  handleBlockClick(entry.block);
                }}
                style={{
                  ...BLOCK_BASE_STYLE,
                  ...toneOf(entry.block.kind),
                  left: entry.leftPx,
                  top: rowTop(index) + (ROW_HEIGHT_PX - BLOCK_HEIGHT_PX) / 2,
                  width: entry.widthPx,
                }}
              >
                {entry.widthPx >= LABEL_MIN_WIDTH_PX ? entry.block.label : null}
              </div>
            );
          })}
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
