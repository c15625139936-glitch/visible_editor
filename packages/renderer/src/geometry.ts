/**
 * 相对值 → 像素的唯一换算处（X05）。
 *
 * 不变量：元素坐标与尺寸在文档里一律是 0–1 相对值，换算成 px 只发生在这里，
 * 组件侧不许再出现 `* canvas.width` 之类的算式，否则编辑 / 播放 / 导出三处
 * 会在不同的舍入路径上漂移。
 *
 * 换算基准（修正后的口径，替代 02 第 9.1 节"一律按画布宽"的废弃写法）：
 *   left   = x · canvas.width
 *   top    = y · canvas.height
 *   width  = width · canvas.width
 *   height = height · canvas.width
 * 即**位置按各轴铺满画布，尺寸只按画布宽取等比**——改画布比例时元素形状不变，
 * 垂直方向不会把方块拉成长条。rotation 为角度，绕元素中心，由 CSS
 * `transform-origin: center` 承担，不在此处做任何矩阵计算。
 *
 * 本文件零 React、零 DOM，可单独在 Node 里测（导出链路同样走它）。
 */
import type { Canvas, Transform } from "@repo/schema";

/** 画布上一个元素的像素矩形；单位 px，rotation 单位角度 */
export interface PixelRect {
  left: number;
  top: number;
  width: number;
  height: number;
  rotation: number;
}

/**
 * 把元素的相对几何换算成像素矩形。
 *
 * 纯函数：不缓存、不读外部状态。`scale` 不参与换算——它只作用于容器的 CSS 缩放，
 * 让同一份 px 结果服务于不同显示倍率，避免两套坐标。
 * 动画覆盖（props）在这一轮不参与：W1 需要时在此处叠加合并后的 transform，
 * 换算公式仍然只有这一份。
 */
export function toPixelRect(transform: Transform, canvas: Canvas): PixelRect {
  return {
    left: transform.x * canvas.width,
    top: transform.y * canvas.height,
    width: transform.width * canvas.width,
    height: transform.height * canvas.width,
    rotation: transform.rotation,
  };
}
