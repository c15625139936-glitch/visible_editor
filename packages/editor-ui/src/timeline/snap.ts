/**
 * 拖拽 / 吸附 / 分割的纯函数（T29）。只算数：不碰 React，不写 doc。
 *
 * 顺序纪律：先 clampTiming 夹进场景边界，再 snapMs 吸参考点。反过来会吸到
 * 场景外的点——越界的参考点根本不该进候选集合。
 */
import type { Doc } from "@repo/schema";
import { pxToMs } from "./layout";
import { buildTracks } from "./tracks";

export const SNAP_THRESHOLD_PX = 6;
export const MIN_BLOCK_MS = 50;

export type DragMode = "move" | "trim-start" | "trim-end";

export interface BlockTiming {
  readonly startMs: number;
  readonly durationMs: number;
}

export interface SnapResult {
  readonly valueMs: number;
  readonly snappedToMs: number | null;
}

/** 参考点：场景起止 + 同场景其他块的起止；关键帧点太密，不作吸附目标 */
export function collectSnapPoints(doc: Doc, selectedSceneId: string, blockId: string): number[] {
  const points = new Set<number>();
  for (const block of buildTracks(doc, selectedSceneId).blocks) {
    if (block.id === blockId) continue;
    if (block.kind === "keyframe") continue;
    points.add(block.startMs);
    points.add(block.endMs);
  }
  return [...points].sort((left, right) => left - right);
}

/** 吸到阈值内最近的参考点；没有命中就原值返回，snappedToMs 置 null */
export function snapMs(
  candidateMs: number,
  points: readonly number[],
  pxPerMs: number,
  thresholdPx: number = SNAP_THRESHOLD_PX,
): SnapResult {
  const thresholdMs = pxToMs(thresholdPx, pxPerMs);
  let best: number | null = null;
  let bestDelta = Number.POSITIVE_INFINITY;
  for (const point of points) {
    const delta = Math.abs(point - candidateMs);
    if (delta <= thresholdMs && delta < bestDelta) {
      best = point;
      bestDelta = delta;
    }
  }
  if (best === null) return { valueMs: candidateMs, snappedToMs: null };
  return { valueMs: best, snappedToMs: best };
}

/** 把一次拖拽结果夹进 [sceneStart, sceneStart + sceneDuration]，最短 MIN_BLOCK_MS */
export function clampTiming(
  timing: BlockTiming,
  mode: DragMode,
  sceneStartMs: number,
  sceneDurationMs: number,
): BlockTiming {
  const sceneEndMs = sceneStartMs + sceneDurationMs;
  const endMs = timing.startMs + timing.durationMs;
  if (mode === "move") {
    const durationMs = Math.min(Math.max(MIN_BLOCK_MS, timing.durationMs), sceneDurationMs);
    const maxStartMs = Math.max(sceneStartMs, sceneEndMs - durationMs);
    const startMs = Math.min(Math.max(timing.startMs, sceneStartMs), maxStartMs);
    return { startMs, durationMs };
  }
  if (mode === "trim-start") {
    const fixedEndMs = Math.min(endMs, sceneEndMs);
    const maxStartMs = Math.max(sceneStartMs, fixedEndMs - MIN_BLOCK_MS);
    const startMs = Math.min(Math.max(timing.startMs, sceneStartMs), maxStartMs);
    return { startMs, durationMs: fixedEndMs - startMs };
  }
  const fixedEndMs = Math.min(Math.max(endMs, timing.startMs + MIN_BLOCK_MS), sceneEndMs);
  return { startMs: timing.startMs, durationMs: fixedEndMs - timing.startMs };
}

/** 在 atMs 处一分为二；两段都短于 minMs 时返回 null（拒绝零宽分割） */
export function splitTimingAt(
  timing: BlockTiming,
  atMs: number,
  minMs: number = MIN_BLOCK_MS,
): [BlockTiming, BlockTiming] | null {
  const headMs = atMs - timing.startMs;
  const tailMs = timing.durationMs - headMs;
  if (headMs < minMs || tailMs < minMs) return null;
  return [
    { startMs: timing.startMs, durationMs: headMs },
    { startMs: atMs, durationMs: tailMs },
  ];
}
