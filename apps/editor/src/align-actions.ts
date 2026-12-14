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
