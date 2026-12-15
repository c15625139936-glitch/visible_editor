/**
 * 「值没有真的变」判定（T26-c3）。
 *
 * 起因：`applyChanges` 是**唯一写入站点**，它每次都重建元素与文档对象；而 `store.commit`
 * 只认对象引用（`next.doc === doc`）。于是「拖回原位松手」「缩放手柄点一下没动」
 * 「旋转回原角度」都会削出一条值不变的新文档 → 历史栈白压一格 → 用户按 Cmd+Z
 * 感觉「撤销了但画面没动」。`align-actions.filterUnchanged` 是同一缺陷在对齐/分布
 * 方向上的另一张脸（T16-c6）。
 *
 * 容差 1e-9 与 `align-actions.ts` 的 1e-6 **不是一个量级、也不是一个用途**：
 * - 这里判「同一个数原样写回」，噪声只来自 clamp01 与吸附的累加尾数（1e-16 量级）；
 * - 那里判「几何计划 vs 元素现值」，计划要过 px→相对值的除法，误差可到 1e-9 量级，
 *   且用户侧容忍 1.5px，所以放宽到 1e-6。
 * 真正的亚像素位移（1e-3）两边都必须照常落库，反例见各自单测。
 */
export const WRITE_EPSILON = 1e-9;

/** 数值按容差比、其它值按 `Object.is`（区分 `0` / `-0`、NaN 这类真差异）。 */
export function sameValue(current: unknown, next: unknown): boolean {
  if (typeof current === "number" && typeof next === "number") {
    return Math.abs(current - next) < WRITE_EPSILON;
  }
  return Object.is(current, next);
}

/** 元素几何四值是否一致（缩放松手用；`rotation` 不在其内）。 */
export function sameTransform(
  current: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
  next: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
): boolean {
  return (
    sameValue(current.x, next.x) &&
    sameValue(current.y, next.y) &&
    sameValue(current.width, next.width) &&
    sameValue(current.height, next.height)
  );
}
