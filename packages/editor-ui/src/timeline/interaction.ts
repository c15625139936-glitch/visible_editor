/**
 * 时间轴拖拽的意图层（T29）。纯函数：把「指针位移」换成「新 timing + 吸附命中」。
 *
 * 组件只负责把指针事件喂成 (origin, deltaPx, snapPoints)；落库归 T14 的命令栈，
 * 这一层刻意不碰 doc、不碰 React，所以能整段单测。
 */
import { DEFAULT_PX_PER_MS } from "./layout";
import { clampTiming, snapMs } from "./snap";
import type { BlockTiming, DragMode } from "./snap";
import type { BlockKind } from "./tracks";

export interface BlockMoveIntent {
  readonly blockId: string;
  readonly kind: BlockKind;
  readonly sceneId: string;
  readonly elementId?: string | undefined;
  readonly audioId?: string | undefined;
  readonly keyframeIndex?: number | undefined;
  readonly property?: string | undefined;
  readonly mode: DragMode;
  readonly startMs: number;
  readonly durationMs: number;
  readonly snappedToMs: number | null;
}

export interface BlockSplitIntent {
  readonly blockId: string;
  readonly kind: BlockKind;
  readonly sceneId: string;
  readonly elementId?: string | undefined;
  readonly audioId?: string | undefined;
  readonly head: BlockTiming;
  readonly tail: BlockTiming;
}

export interface DragOrigin {
  readonly mode: DragMode;
  readonly startMs: number;
  readonly durationMs: number;
  readonly sceneStartMs: number;
  readonly sceneDurationMs: number;
}

export interface DragResult {
  readonly startMs: number;
  readonly durationMs: number;
  readonly snappedToMs: number | null;
}

/** 像素位移 → 毫秒位移；必须保留符号，pxToMs 会夹到 0，不能用于拖拽 */
export function timelineDeltaMs(deltaPx: number, pxPerMs: number): number {
  const ratio = pxPerMs <= 0 ? DEFAULT_PX_PER_MS : pxPerMs;
  return Math.round(deltaPx / ratio);
}

export function applyDrag(
  origin: DragOrigin,
  deltaPx: number,
  pxPerMs: number,
  snapPoints: readonly number[],
): DragResult {
  const deltaMs = timelineDeltaMs(deltaPx, pxPerMs);
  const candidate: BlockTiming =
    origin.mode === "trim-end"
      ? { startMs: origin.startMs, durationMs: origin.durationMs + deltaMs }
      : origin.mode === "trim-start"
        ? { startMs: origin.startMs + deltaMs, durationMs: origin.durationMs - deltaMs }
        : { startMs: origin.startMs + deltaMs, durationMs: origin.durationMs };
  const clamped = clampTiming(candidate, origin.mode, origin.sceneStartMs, origin.sceneDurationMs);
  const edgeMs = origin.mode === "trim-end" ? clamped.startMs + clamped.durationMs : clamped.startMs;
  const snapped = snapMs(edgeMs, snapPoints, pxPerMs);
  if (snapped.snappedToMs === null) return { ...clamped, snappedToMs: null };
  const shiftMs = snapped.valueMs - edgeMs;
  if (origin.mode === "move") {
    const moved = clampTiming(
      { startMs: clamped.startMs + shiftMs, durationMs: clamped.durationMs },
      "move",
      origin.sceneStartMs,
      origin.sceneDurationMs,
    );
    return { ...moved, snappedToMs: moved.startMs === snapped.valueMs ? snapped.snappedToMs : null };
  }
  if (origin.mode === "trim-start") {
    const fixedEndMs = clamped.startMs + clamped.durationMs;
    const trimmed = clampTiming(
      { startMs: snapped.valueMs, durationMs: fixedEndMs - snapped.valueMs },
      "trim-start",
      origin.sceneStartMs,
      origin.sceneDurationMs,
    );
    return { ...trimmed, snappedToMs: trimmed.startMs === snapped.valueMs ? snapped.snappedToMs : null };
  }
  const trimmedEnd = clampTiming(
    { startMs: clamped.startMs, durationMs: snapped.valueMs - clamped.startMs },
    "trim-end",
    origin.sceneStartMs,
    origin.sceneDurationMs,
  );
  const hitEnd = trimmedEnd.startMs + trimmedEnd.durationMs === snapped.valueMs;
  return { ...trimmedEnd, snappedToMs: hitEnd ? snapped.snappedToMs : null };
}
