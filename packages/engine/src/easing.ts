/**
 * T11 五种缓动曲线。
 *
 * 契约：定义域 [0,1]，端点严格固定 f(0)=0、f(1)=1——关键帧首末帧的值必须与静态值
 * 完全对齐，任何超过 1e-12 的端点漂移都会让"停在末帧"与"没有动画"看起来不同。
 * spring 允许中段回弹越界（约 1.25），这是它区别于 easeOut 的唯一理由。
 * 越界输入由 ease() 夹平到端点，不做外插。
 */
export type EasingName = "linear" | "easeIn" | "easeOut" | "easeInOut" | "spring";

const cubicIn = (u: number): number => u * u * u;

export const EASINGS: Record<EasingName, (u: number) => number> = {
  linear: (u) => u,
  easeIn: (u) => cubicIn(u),
  easeOut: (u) => 1 - cubicIn(1 - u),
  easeInOut: (u) => (u < 0.5 ? 4 * cubicIn(u) : 1 - cubicIn(-2 * u + 2) / 2),
  spring: (u) => 1 - Math.cos(3 * Math.PI * u) * (1 - u) * Math.exp(-3 * u),
};

/** 归一化进度夹平：[0,1] 之外一律取端点；NaN 视为 0（宁可不动，不要炸） */
export function clampProgress(u: number): number {
  if (!Number.isFinite(u)) return 0;
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  return u;
}

/** 按名字取曲线值；未知名字不会发生（schema 枚举与本表一一对应，由用例钉住） */
export function ease(name: EasingName, u: number): number {
  return EASINGS[name](clampProgress(u));
}
