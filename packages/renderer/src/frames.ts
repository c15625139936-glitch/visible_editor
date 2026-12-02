/**
 * 帧序列规划（X07）。纯算术，不读时钟、不读 Date、不碰 DOM——
 * 导出与测试都能用同一份规划，这是"导出可复现"的第一步。
 *
 * 口径：
 * - 帧数 = ceil(duration / 1000 · fps)
 * - t_i = ceil(i · 1000 / fps)——向上取整保证每个 t 都是整数毫秒
 *   （schema 的 Milliseconds 是 int，engine 的 locateFrame 也只收整数 t）
 * - 末帧严格 < duration；序列严格单调递增
 *
 * 这里**不做**全局 t → 场景/局部 t 的换算，那是 engine 的职责（C3）。
 */

export interface FramePlanOptions {
  /** 作品总长，毫秒（可以是小数毫秒，帧点仍向上取整为整数） */
  duration: number;
  /** 导出帧率 */
  fps: number;
}

/**
 * 规划导出帧的全局毫秒序列。
 *
 * 不做业务上限校验：fps / duration 的合法区间归 schema 的 LIMITS（zod 是唯一校验层），
 * 这里只挡住会让序列退化（空转、死循环、NaN）的非正值，返回空序列而不是抛错。
 */
export function planFrames(options: FramePlanOptions): readonly number[] {
  const { duration, fps } = options;
  if (!(duration > 0) || !(fps > 0) || !Number.isFinite(duration) || !Number.isFinite(fps)) {
    return [];
  }

  const count = Math.ceil((duration / 1000) * fps);
  const frames: number[] = [];

  for (let i = 0; i < count; i += 1) {
    const t = Math.ceil((i * 1000) / fps);
    // 边界保护：向上取整可能把末帧顶到 duration 上，那帧不存在就不导
    if (t >= duration) break;
    // 高帧率短时长时相邻帧可能撞在同一整数毫秒上，撞了就跳过保持严格单调
    const previous = frames[frames.length - 1];
    if (previous !== undefined && t <= previous) continue;
    frames.push(t);
  }

  return frames;
}

/** 文档总时长（场景首尾相接）。读文档，不做时间换算。 */
export function totalDuration(doc: { scenes: readonly { duration: number }[] }): number {
  return doc.scenes.reduce((sum, scene) => sum + scene.duration, 0);
}
