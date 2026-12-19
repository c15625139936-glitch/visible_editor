/**
 * 0–1 进度类动画的两个小工具（T54：擦除 / 打字机）。
 *
 * 为什么单独一个文件：`wipe`（擦除进度）与 `reveal`（逐字进度）都来自动画覆盖表，
 * 都是"0 到 1 的一个数"，都要夹取、都要定长小数、都要能写出可断言的字符串。
 * 摊在 SceneRenderer 与 text renderer 里各写一遍，两边迟早会在舍入上漂移。
 */

/** 夹到 [0, 1]；非有限数（NaN / Infinity）一律按 0——动画数值写坏了不该整块消失或整块出现 */
export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

/** 保留 4 位小数：`inset(0 33.3333% 0 0)` 这种串要可断言，也要避免 0.1+0.2 那类尾巴 */
export function round4(value: number): number {
  return Math.round(value * 1e4) / 1e4;
}

/** 0–1 进度 → 已显示的字符数（按码点算，不让 emoji 被切成半个） */
export function revealedChars(text: string, progress: number): number {
  const chars = Array.from(text);
  return Math.round(chars.length * clamp01(progress));
}
