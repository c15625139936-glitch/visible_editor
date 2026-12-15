/**
 * 对齐 / 分布的操作计划（T16-f）。
 *
 * 纯函数：把「选中元素 + 画布尺寸」换成「每个元素该挪到哪」。
 * 几何来自 `@repo/editor-core` 的 `alignPositions` / `distributePositions`，但必须先在
 * **画布 px** 里算——相对值里 `y` 的基准是画布高、`height` 的基准是画布宽，直接把相对值
 * 当矩形用，纵向对齐会按 W/H 比例漂（1280×720 时差 1.78 倍）。
 */
import { alignPositions, distributePositions } from "@repo/editor-core";

export type AlignAction =
  | "left" | "hcenter" | "right"
  | "top" | "vcenter" | "bottom"
  | "distribute-x" | "distribute-y";

export interface AlignTarget {
  readonly id: string;
  readonly transform: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
}

export interface AlignPlan {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export function planAlign(
  targets: readonly AlignTarget[],
  action: AlignAction,
  canvas: { readonly width: number; readonly height: number },
): readonly AlignPlan[] {
  if (targets.length === 0) return [];
  const boxes = targets.map((target) => ({
    x: target.transform.x * canvas.width,
    y: target.transform.y * canvas.height,
    width: target.transform.width * canvas.width,
    height: target.transform.height * canvas.width,
  }));
  const positions =
    action === "distribute-x"
      ? distributePositions(boxes, "x")
      : action === "distribute-y"
        ? distributePositions(boxes, "y")
        : alignPositions(boxes, action);
  return targets.map((target, index) => {
    const p = positions[index]!;
    return {
      id: target.id,
      x: p.x / canvas.width,
      y: p.y / canvas.height,
      width: target.transform.width,
      height: target.transform.height,
    };
  });
}

/**
 * 期划与现值的容差（相对值）。分布是按 gap 逐段累加出来的，c.x 与累加结果会差
 * 1e-17 量级的浮点尾数，用 === 判「没动」会漏掉这些本该跳过的命令。
 * 1e-6 相对值在 1280 宽画布上约 0.0013px，远低于 e2e 的 1.5px 容差。
 */
const NOOP_EPSILON = 1e-6;

/**
 * 剔掉与现值相同的计划（T26-c2）。planAlign 是纯几何，**不关心元素现在在哪**：
 * 三元素已经左对齐时再点一次「左对齐」，它照样吐出三条与现值一字不差的 element.transform；
 * 而 applyElementTransform 不做等值短路 → 文档引用变了 → applyDocCommands 的
 * `next === from` 判据失效 → store.commit 落一次 → 撤销栈多一格「按了没反应」的历史。
 *
 * 为什么放在调用方而不是 apply.ts 里做等值短路：element.transform 是通用命令，
 * 「值没变也算一次修改」在拖拽结束这类场景里是可接受的语义，只有对齐/分布这种
 * 纯可重入操作需要幂等。
 */
export function filterUnchanged(
  plans: readonly AlignPlan[],
  targets: readonly AlignTarget[],
): readonly AlignPlan[] {
  return plans.filter((plan) => {
    const target = targets.find((item) => item.id === plan.id);
    if (target === undefined) return false;
    const current = target.transform;
    return (
      Math.abs(plan.x - current.x) > NOOP_EPSILON ||
      Math.abs(plan.y - current.y) > NOOP_EPSILON ||
      Math.abs(plan.width - current.width) > NOOP_EPSILON ||
      Math.abs(plan.height - current.height) > NOOP_EPSILON
    );
  });
}
