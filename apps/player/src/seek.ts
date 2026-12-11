export function clampSeekMs(ms: number, totalMs: number): number {
  if (!Number.isFinite(ms)) return 0;
  const upper = totalMs > 0 ? totalMs - 1 : 0;
  const rounded = Math.round(ms);
  if (rounded < 0) return 0;
  return rounded > upper ? upper : rounded;
}
