/**
 * 旋转角度几何（T16-e 第一刀）。
 *
 * 纯函数：只把「指针在哪」换成角度，以及吸附与归一。手柄、预览、落库在 T16-e2。
 * 角度口径与文档一致：**度**、CSS `rotate()` 的方向，屏幕上顺时针为正；
 * 0° 指向世界 +x（向右），90° 指向 +y（向下）。
 */

/** 把任意角度折进 (-180, 180]，避免多转一圈后数值越滚越大 */
export function normalizeDeg(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  const wrapped = ((deg % 360) + 360) % 360;
  return wrapped > 180 ? wrapped - 360 : wrapped;
}

/** 从中心指向指针的方向角：atan2 的 y 向下，正好让顺时针为正 */
export function angleFromCenter(
  center: { readonly x: number; readonly y: number },
  point: { readonly x: number; readonly y: number },
): number {
  return (Math.atan2(point.y - center.y, point.x - center.x) * 180) / Math.PI;
}

/** 就近吸附到 step 的整数倍；`enabled: false` 原样返回（修饰键语义由宿主传） */
export function snapAngle(deg: number, step: number, enabled: boolean): number {
  if (!enabled || step <= 0) return deg;
  return Math.round(deg / step) * step;
}

/** 由「起始角度 → 当前角度」的差值累加到原旋转上，再归一（手柄走这条链） */
export function rotationFromDrag(
  startRotation: number,
  startAngle: number,
  currentAngle: number,
): number {
  return normalizeDeg(startRotation + (currentAngle - startAngle));
}

/** 正交吸附：离 0/90/180/270 在 tol 度以内就钉住，否则原样返回 */
export function snapOrthogonal(deg: number, tol: number): number {
  const nearest = Math.round(deg / 90) * 90;
  return Math.abs(deg - nearest) <= tol ? normalizeDeg(nearest) : deg;
}
