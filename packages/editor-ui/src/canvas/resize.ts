/**
 * 画布缩放（T24-a）：8 个手柄 → 新矩形 + 被拖边的吸附。
 *
 * 本模块对**单位无意见**：传相对值就是相对值空间，传画布 px 就是 px 空间。
 * 唯一的硬要求是「x、y、width、height 用同一把尺子」——因为 `toPixelRect` 的契约是
 * left=x·W、top=y·H、width·W、height·W，纵向位置与纵向尺寸基准不同（W≠H 时 1 单位 y
 * 并不等于 1 单位 h）。控件层因此一律换算到画布 px 再做缩放，见 ElementLayer。
 */

export interface HandleAnchor {
  /** 0 = 左/上边，0.5 = 该轴中点（不动），1 = 右/下边 */
  readonly fx: 0 | 0.5 | 1;
  readonly fy: 0 | 0.5 | 1;
}

export interface ResizeRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface ResizeGuides {
  readonly x: readonly number[];
  readonly y: readonly number[];
}

export interface ResizeResult {
  readonly rect: ResizeRect;
  readonly guides: ResizeGuides;
}

export interface ResizeOptions {
  /** 最小边长，单位与传入坐标一致；相对值空间默认 0.02 */
  readonly minSize?: number | undefined;
}

export interface SnapBounds {
  /** 该轴上的画布边界；相对值空间是 [0,1]，px 空间是 [0,W] / [0,H] */
  readonly x: readonly [number, number];
  readonly y: readonly [number, number];
}

export interface ResizeSnapOptions extends ResizeOptions {
  /** 传 false 时不做吸附（修饰键按下） */
  readonly enabled?: boolean | undefined;
  readonly bounds?: SnapBounds | undefined;
}

const DEFAULT_MIN_SIZE = 0.02;
const DEFAULT_BOUNDS: SnapBounds = { x: [0, 1], y: [0, 1] };

function minSizeOf(options?: ResizeOptions): number {
  const value = options?.minSize ?? DEFAULT_MIN_SIZE;
  return value > 0 ? value : DEFAULT_MIN_SIZE;
}

/**
 * 只改 anchor 指定的那两条边；中线手柄在那一轴完全不动。
 * 不做画布内夹取：越界元素按边界裁切（CAN-08 口径），缩放不该偷偷把它拖回画布内。
 */
export function resizeRect(
  rect: ResizeRect,
  anchor: HandleAnchor,
  dx: number,
  dy: number,
  options?: ResizeOptions,
): ResizeRect {
  const min = minSizeOf(options);
  let x = rect.x;
  let y = rect.y;
  let width = rect.width;
  let height = rect.height;

  if (anchor.fx === 0) {
    const right = rect.x + rect.width;
    width = right - (rect.x + dx);
    if (width < min) {
      width = min;
      x = right - min;
    } else {
      x = rect.x + dx;
    }
  } else if (anchor.fx === 1) {
    width = rect.width + dx;
    if (width < min) width = min;
  }

  if (anchor.fy === 0) {
    const bottom = rect.y + rect.height;
    height = bottom - (rect.y + dy);
    if (height < min) {
      height = min;
      y = bottom - min;
    } else {
      y = rect.y + dy;
    }
  } else if (anchor.fy === 1) {
    height = rect.height + dy;
    if (height < min) height = min;
  }

  return { x, y, width, height };
}

function targetsXOf(others: readonly ResizeRect[], bounds: readonly [number, number]): number[] {
  const targets = [bounds[0], bounds[1]];
  for (const other of others) {
    targets.push(other.x, other.x + other.width / 2, other.x + other.width);
  }
  return targets;
}

function targetsYOf(others: readonly ResizeRect[], bounds: readonly [number, number]): number[] {
  const targets = [bounds[0], bounds[1]];
  for (const other of others) {
    targets.push(other.y, other.y + other.height / 2, other.y + other.height);
  }
  return targets;
}

interface BestHit {
  readonly delta: number;
  readonly line: number;
}

function bestHit(edge: number, targets: readonly number[], threshold: number): BestHit | null {
  let best: BestHit | null = null;
  for (const target of targets) {
    const delta = target - edge;
    if (Math.abs(delta) > threshold) continue;
    if (best === null || Math.abs(delta) < Math.abs(best.delta)) {
      best = { delta, line: target };
    }
  }
  return best;
}

/** 只吸「正在被拖的那条边」：变的是宽高，不是位移（位移版见 canvas/snap.ts 的 snapMove） */
export function snapResizeEdges(
  rect: ResizeRect,
  anchor: HandleAnchor,
  others: readonly ResizeRect[],
  threshold: number,
  options?: ResizeSnapOptions,
): ResizeResult {
  if (options?.enabled === false || threshold <= 0) return { rect, guides: { x: [], y: [] } };

  const bounds = options?.bounds ?? DEFAULT_BOUNDS;
  let out = rect;
  let lineX: number | null = null;
  let lineY: number | null = null;

  if (anchor.fx !== 0.5) {
    const edge = anchor.fx === 0 ? rect.x : rect.x + rect.width;
    const hit = bestHit(edge, targetsXOf(others, bounds.x), threshold);
    if (hit !== null) {
      out = resizeRect(out, { fx: anchor.fx, fy: 0.5 }, hit.delta, 0, options);
      lineX = hit.line;
    }
  }

  if (anchor.fy !== 0.5) {
    const edge = anchor.fy === 0 ? rect.y : rect.y + rect.height;
    const hit = bestHit(edge, targetsYOf(others, bounds.y), threshold);
    if (hit !== null) {
      out = resizeRect(out, { fx: 0.5, fy: anchor.fy }, 0, hit.delta, options);
      lineY = hit.line;
    }
  }

  return {
    rect: out,
    guides: {
      x: lineX === null ? [] : [lineX],
      y: lineY === null ? [] : [lineY],
    },
  };
}
