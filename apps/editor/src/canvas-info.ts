/**
 * 画布尺寸的展示口径（TML-11a）。
 *
 * 为什么只展示不给改：画布尺寸是**作品级**属性（不变量③），元素坐标存 0–1 相对值，
 * 播放页、导出、分享预览全都按它换算。改它等于给全部场景换画幅，文字换行与构图会一起变；
 * 而界面上给一个「能改」的输入框，等于承诺一件产品还没决定要不要的事。
 * 命令层的 `canvas.set` 早就存在（`AUD-01` 审计把它列为"有命令无界面"），所以这里
 * 不写 `TODO: 实现 canvas.set`——写的是**为什么现在不开**，让后来人知道缺口在哪、门槛是什么。
 */

export interface CanvasDims {
  readonly width: number;
  readonly height: number;
}

/** 这段文案会原样出现在顶栏的画布气泡里，所以必须能独立读懂 */
export const CANVAS_LOCK_REASON =
  "画布尺寸是作品级属性：元素坐标存 0–1 相对值，播放、导出、分享预览都按它换算。" +
  "改它等于给所有场景换画幅，文字换行与构图会一起变，所以界面只展示、不开放改写。" +
  "命令层已备 canvas.set —— 等「一套内容同时出横版与竖版」真的排期时再开。";

function isDrawable(dims: CanvasDims): boolean {
  return (
    Number.isInteger(dims.width) &&
    Number.isInteger(dims.height) &&
    dims.width > 0 &&
    dims.height > 0
  );
}

/** `画布 640 × 360`；尺寸非法时退回"尺寸未定"，不硬造数字 */
export function canvasSizeLabel(dims: CanvasDims): string {
  if (!isDrawable(dims)) return "画布 尺寸未定";
  return `画布 ${String(dims.width)} × ${String(dims.height)}`;
}

/**
 * 约分后的画幅比：640×360 → `16:9`。竖版作品读起来是 `9:16`，与用户对"横/竖"的直觉一致。
 * 约不出来（质数尺寸）就退成原始比值，不强行凑一个常见比例。
 */
export function canvasAspectLabel(dims: CanvasDims): string {
  if (!isDrawable(dims)) return "";
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  const divisor = gcd(dims.width, dims.height);
  return `${String(dims.width / divisor)}:${String(dims.height / divisor)}`;
}
