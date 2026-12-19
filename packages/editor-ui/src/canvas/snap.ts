/**
 * 画布吸附（T16-a / T48a）：其他元素三边 + 画布边缘 + **画布中线**，并返回**全部**命中参考线。
 *
 * 输入输出都是**相对单位**（0–1，与文档 transform 同一套），不碰像素——
 * 缩放与偏移是宿主的事，纯函数只对文档世界负责（与 timeline/snap.ts 对毫秒负责同理）。
 *
 * CAN-09 的三条口径都在这里可测：
 * ① 阈值内吸附并对齐；② 超出阈值一律不动；③ enabled:false（按住修饰键）时不动。
 *
 * T48a 两处改动（PRD E-07 实差，见 docs 165 §2）：
 * 1. 目标表补 `0.5` 画布中线。原来只有 `[0, 1]`，所以"对齐画布中间"这件事根本吸不上。
 * 2. `guides` 从 `{x: number[], y: number[]}` 改成 `SnapLine[]`：一次吸附会同时命中多条线
 *    （贴住左邻的同时，右边界可能正好对齐另一个元素），只报 `bestHit` 那一条会漏画。
 *    位移仍只取每轴**一条**（bestHit）——dx 是单一数值，不能同时满足两个不同 delta。
 *    分工：位移取最优，参考线取"吸附后所有确实对齐的线"。
 *
 * T48b 追加：等距参考线（PRD E-07「等距参考线」）。
 * 间距不是"一条线"而是一段区间，硬塞进 `SnapLine{position}` 会让每个消费点都要分支，
 * 所以另开 `SnapSpacing{axis, at, from, to, gap}`。
 * 优先级：**边/中线吸附优先，边吸不上才试间距吸附**——贴边是用户明确意图，
 * 间距均衡更像"顺手帮你摆正"，两者同时命中时按前者走（用例钉住了这条）。
 */

export interface SnapRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** `center` = 中线对齐（画布中线，或两个元素的中心线），UI 用虚线区分 */
export type SnapKind = "edge" | "center";
export type SnapAxis = "x" | "y";

export interface SnapLine {
  readonly axis: SnapAxis;
  /** 相对单位；x 轴是竖直参考线的横向位置，y 轴是水平参考线的纵向位置 */
  readonly position: number;
  readonly kind: SnapKind;
}

/**
 * 等距参考线（T48b）：一段"缺口"。
 * `axis` 是缺口展开的方向；`at` 是画在另一轴上的位置（元素中线），`from`/`to` 是缺口两端。
 * 两侧缺口相等时一次给两条，渲染成两端虚线夹住的间距提示。
 */
export interface SnapSpacing {
  readonly axis: SnapAxis;
  readonly at: number;
  readonly from: number;
  readonly to: number;
  /** `to - from`，判"两侧相等"与 e2e 读数都用它 */
  readonly gap: number;
}

export interface SnapMoveResult {
  readonly dx: number;
  readonly dy: number;
  /** 吸附落定之后**所有**确实对齐的参考线（可能多条，可能为空） */
  readonly guides: readonly SnapLine[];
  /** 间距吸附命中时的两侧缺口（没命中就是空数组） */
  readonly spacings: readonly SnapSpacing[];
}

/** 旧结构（`{x: [], y: []}`）已废弃：保留类型名只为让外部 import 不炸，新代码用 `SnapLine` */
export interface SnapGuides {
  readonly x: readonly number[];
  readonly y: readonly number[];
}

export interface SnapOptions {
  /** 传 false 时不做任何吸附（修饰键按下） */
  readonly enabled?: boolean | undefined;
}

/** 吸附阈值（相对单位）：画布短边的 0.8% */
export const SNAP_THRESHOLD_REL = 0.008;

/** 画布中线位置（相对单位） */
export const CANVAS_CENTER_REL = 0.5;

/**
 * 判定"已经对齐"的容差。
 * 吸附后的坐标是 `raw + delta` 的浮点减法结果，不会精确等于目标值；
 * 1e-6 相对单位在 1280 宽画布上约 0.0013px，远小于任何可见误差。
 */
const ALIGNED_EPS = 1e-6;

const NO_SNAP: SnapMoveResult = { dx: 0, dy: 0, guides: [], spacings: [] };

interface SnapTarget {
  readonly position: number;
  readonly kind: SnapKind;
}

/** 一个矩形在某个轴上的三条可吸位置：起、中、止 */
function edgesOf(start: number, size: number): readonly SnapTarget[] {
  return [
    { position: start, kind: "edge" },
    { position: start + size / 2, kind: "center" },
    { position: start + size, kind: "edge" },
  ];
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

/** 目标表：画布两条边 + 画布中线 + 其他元素三边 */
function targetsOf(others: readonly SnapRect[], axis: SnapAxis): readonly SnapTarget[] {
  const list: SnapTarget[] = [
    { position: 0, kind: "edge" },
    { position: 1, kind: "edge" },
    { position: CANVAS_CENTER_REL, kind: "center" },
  ];
  for (const other of others) {
    const start = axis === "x" ? other.x : other.y;
    const size = axis === "x" ? other.width : other.height;
    list.push(...edgesOf(start, size));
  }
  return list;
}

/**
 * 收集吸附落定后确实对齐的参考线。
 *
 * 同一个位置可能既是画布中线又是某个元素的中心线，只画一条；
 * 位置相同时 `center` 优先（中线语义更强，线型跟着它走）。
 */
function alignedLines(
  start: number,
  size: number,
  targets: readonly SnapTarget[],
  axis: SnapAxis,
): readonly SnapLine[] {
  const lines: SnapLine[] = [];
  for (const edge of edgesOf(start, size)) {
    for (const target of targets) {
      if (Math.abs(target.position - edge.position) > ALIGNED_EPS) continue;
      const index = lines.findIndex((line) => Math.abs(line.position - target.position) <= ALIGNED_EPS);
      if (index >= 0) {
        if (lines[index]?.kind === "edge" && target.kind === "center") {
          lines[index] = { axis, position: target.position, kind: "center" };
        }
        continue;
      }
      lines.push({ axis, position: target.position, kind: target.kind });
    }
  }
  return lines;
}

/** 两个区间是否有重叠（间距只在"同一行/同一列"的元素之间有意义） */
function overlaps(start: number, size: number, otherStart: number, otherSize: number): boolean {
  return start < otherStart + otherSize && otherStart < start + size;
}

interface SpacingHit {
  readonly delta: number;
  readonly spacings: readonly SnapSpacing[];
}

/**
 * 等距吸附（T48b）：同一行里，左右最近邻到自身的两个缺口调成相等。
 *
 * 只认"紧邻"：左取所有完全在左侧的元素里**最靠右**的右边，右取最靠左的左边；
 * 中间夹着的其它元素不参与（它们不构成这段缺口）。
 * 没有双侧邻居、或元素与邻居重叠（缺口为负）时一律不吸附——宁可不吸，也别把元素强行拽走。
 */
function spacingSnap(
  moving: SnapRect,
  others: readonly SnapRect[],
  axis: SnapAxis,
  threshold: number,
): SpacingHit | null {
  const pos = axis === "x" ? moving.x : moving.y;
  const size = axis === "x" ? moving.width : moving.height;
  const cross = axis === "x" ? moving.y : moving.x;
  const crossSize = axis === "x" ? moving.height : moving.width;

  let before = Number.NEGATIVE_INFINITY;
  let after = Number.POSITIVE_INFINITY;
  for (const other of others) {
    const otherPos = axis === "x" ? other.x : other.y;
    const otherSize = axis === "x" ? other.width : other.height;
    const otherCross = axis === "x" ? other.y : other.x;
    const otherCrossSize = axis === "x" ? other.height : other.width;
    if (!overlaps(cross, crossSize, otherCross, otherCrossSize)) continue;
    const end = otherPos + otherSize;
    if (end <= pos + ALIGNED_EPS && end > before) before = end;
    if (otherPos >= pos + size - ALIGNED_EPS && otherPos < after) after = otherPos;
  }
  if (!Number.isFinite(before) || !Number.isFinite(after)) return null;

  const gapBefore = pos - before;
  const gapAfter = after - (pos + size);
  if (gapBefore < 0 || gapAfter < 0) return null;

  // 令两侧相等：s − before = after − (s + size)
  const target = (before + after - size) / 2;
  const delta = target - pos;
  if (Math.abs(delta) > threshold) return null;

  const start = pos + delta;
  const at = cross + crossSize / 2;
  return {
    delta,
    spacings: [
      { axis, at, from: before, to: start, gap: start - before },
      { axis, at, from: start + size, to: after, gap: after - (start + size) },
    ],
  };
}

export function snapMove(
  moving: SnapRect,
  others: readonly SnapRect[],
  threshold: number,
  options?: SnapOptions,
): SnapMoveResult {
  if (options?.enabled === false || threshold <= 0) return NO_SNAP;

  const targetsX = targetsOf(others, "x");
  const targetsY = targetsOf(others, "y");

  const hitX = bestHit(
    edgesOf(moving.x, moving.width).map((edge) => edge.position),
    targetsX.map((target) => target.position),
    threshold,
  );
  const hitY = bestHit(
    edgesOf(moving.y, moving.height).map((edge) => edge.position),
    targetsY.map((target) => target.position),
    threshold,
  );

  // 边/中线吸得上就不再看间距（贴边是明确意图，间距均衡只是顺手摆正）
  const dx = hitX === null ? 0 : hitX.delta;
  const spacingX = hitX === null ? spacingSnap(moving, others, "x", threshold) : null;
  const adjusted = spacingX === null ? moving : { ...moving, x: moving.x + spacingX.delta };
  const spacingY = hitY === null ? spacingSnap(adjusted, others, "y", threshold) : null;
  const dxFinal = spacingX === null ? dx : spacingX.delta;
  const dy = hitY === null ? (spacingY === null ? 0 : spacingY.delta) : hitY.delta;

  return {
    dx: dxFinal,
    dy,
    guides: [
      ...alignedLines(moving.x + dxFinal, moving.width, targetsX, "x"),
      ...alignedLines(moving.y + dy, moving.height, targetsY, "y"),
    ],
    spacings: [...(spacingX === null ? [] : spacingX.spacings), ...(spacingY === null ? [] : spacingY.spacings)],
  };
}
