/**
 * 画布吸附（T16-a）：三边对齐 + 画布边界。
 *
 * 输入输出都是**相对单位**（0–1，与文档 transform 同一套），不碰像素——
 * 缩放与偏移是宿主的事，纯函数只对文档世界负责（与 timeline/snap.ts 对毫秒负责同理）。
 *
 * CAN-09 的三条口径都在这里可测：
 * ① 阈值内吸附并对齐；② 超出阈值一律不动；③ enabled:false（按住修饰键）时不动。
 */

export interface SnapRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface SnapGuides {
  /** 命中的竖直参考线（相对单位 x） */
  readonly x: readonly number[];
  /** 命中的水平参考线（相对单位 y） */
  readonly y: readonly number[];
}

export interface SnapMoveResult {
  readonly dx: number;
  readonly dy: number;
  readonly guides: SnapGuides;
}

export interface SnapOptions {
  /** 传 false 时不做任何吸附（修饰键按下） */
  readonly enabled?: boolean | undefined;
}

/** 吸附阈值（相对单位）：画布短边的 0.8% */
export const SNAP_THRESHOLD_REL = 0.008;

const NO_SNAP: SnapMoveResult = { dx: 0, dy: 0, guides: { x: [], y: [] } };

/** 三边：起、中、止 */
function edgesOf(start: number, size: number): readonly number[] {
  return [start, start + size / 2, start + size];
}

interface BestHit {
  readonly delta: number;
  readonly line: number;
}

/** 阈值内绝对值最小的命中；同距取先遇到的（结果与遍历顺序之外的因素无关） */
function bestHit(from: readonly number[], targets: readonly number[], threshold: number): BestHit | null {
  let best: BestHit | null = null;
  for (const value of from) {
    for (const target of targets) {
      const delta = target - value;
      if (Math.abs(delta) > threshold) continue;
      if (best === null || Math.abs(delta) < Math.abs(best.delta)) {
        best = { delta, line: target };
      }
    }
  }
  return best;
}

export function snapMove(
  moving: SnapRect,
  others: readonly SnapRect[],
  threshold: number,
  options?: SnapOptions,
): SnapMoveResult {
  if (options?.enabled === false || threshold <= 0) return NO_SNAP;

  const targetsX: number[] = [0, 1];
  const targetsY: number[] = [0, 1];
  for (const other of others) {
    targetsX.push(...edgesOf(other.x, other.width));
    targetsY.push(...edgesOf(other.y, other.height));
  }

  const hitX = bestHit(edgesOf(moving.x, moving.width), targetsX, threshold);
  const hitY = bestHit(edgesOf(moving.y, moving.height), targetsY, threshold);

  return {
    dx: hitX === null ? 0 : hitX.delta,
    dy: hitY === null ? 0 : hitY.delta,
    guides: {
      x: hitX === null ? [] : [hitX.line],
      y: hitY === null ? [] : [hitY.line],
    },
  };
}
