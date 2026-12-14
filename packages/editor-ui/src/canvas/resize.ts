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

/**
 * 旋转元素的缩放（T16-d）：把指针位移换到元素局部轴，再把「对角 / 对边中点」钉在世界上。
 *
 * `rect` 是元素**未旋转时**的画布 px 矩形（left/top 为盒子左上角），`rotationDeg` 为
 * `transform.rotation`（角度，CSS `rotate()` 正角在屏幕上顺时针）。旋转元素不能套用
 * `resizeRect`：那一版按轴对齐算，旋转后「变宽」在世界里是斜着的，且中心会漂。
 */
export function resizeRotatedRect(
  rect: ResizeRect,
  anchor: HandleAnchor,
  dx: number,
  dy: number,
  rotationDeg: number,
  options?: ResizeOptions,
): ResizeRect {
  const min = minSizeOf(options);
  const rad = (rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  // 局部轴在世界里的方向：u 为盒子 x 轴，v 为盒子 y 轴
  const ux = cos;
  const uy = sin;
  const vx = -sin;
  const vy = cos;
  // 世界位移投影到局部轴：只有沿该轴的分量改对应的边长
  const localX = dx * ux + dy * uy;
  const localY = dx * vx + dy * vy;
  const sx = anchor.fx === 0 ? -1 : anchor.fx === 1 ? 1 : 0;
  const sy = anchor.fy === 0 ? -1 : anchor.fy === 1 ? 1 : 0;

  let width = rect.width + sx * localX;
  let height = rect.height + sy * localY;
  if (width < min) width = min;
  if (height < min) height = min;

  const cx = rect.x + rect.width / 2;
  const cy = rect.y + rect.height / 2;
  // 被钉住的参考点（拖动点的对角；边手柄取对边中点）：缩放前后世界坐标不变
  const refX = cx - ((sx * rect.width) / 2) * ux - ((sy * rect.height) / 2) * vx;
  const refY = cy - ((sx * rect.width) / 2) * uy - ((sy * rect.height) / 2) * vy;
  const nextCx = refX + ((sx * width) / 2) * ux + ((sy * height) / 2) * vx;
  const nextCy = refY + ((sx * width) / 2) * uy + ((sy * height) / 2) * vy;

  return { x: nextCx - width / 2, y: nextCy - height / 2, width, height };
}
