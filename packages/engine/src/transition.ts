/**
 * 转场窗口求值（PRD A-05）。
 *
 * 一件事：给定"哪一幕 + 场景内局部时间"，回答"这一刻是否处在转场里、进度多少、
 * 上一幕定格在哪一帧"。所有判断都是**纯函数**，不碰 DOM、不碰时钟——播放页与导出
 * 各自调它，保证两边看到同一个进度（P5 的前提）。
 *
 * 三条口径（都写死在这里，别处不许再算一次）：
 *
 * 1. **重叠式，不加总时长**。转场不是插在场景之间的额外时间，而是"新场景开头的
 *    `d` 毫秒"与"旧场景的终帧"叠加。因此文档总时长仍是 `Σ scene.duration`，
 *    所有既有时间换算（`locateFrame` / `planFrames` / 台账里的时长判据）不变。
 * 2. **旧场景在转场期定格在它最后一毫秒（`duration - 1`）**，不再继续播。理由：
 *    PPT 心智里翻过去的页是静的；若让旧场景继续跑，它的元素会在转场期"再演一遍
 *    结尾"，而那一遍观众根本看不清。
 *    为什么是 `duration - 1` 而不是 `duration`：`resolveScene` 的可见性判断是
 *    左闭右开（`t < start + duration`）且要求 `t < scene.duration`，传 `duration`
 *    会得到**一整幕全不可见**的空帧——上一幕在转场期直接变黑。这是踩过的坑，
 *    用例专门钉住它。
 * 3. **第一幕没有转场**。它没有"上一幕"，转场参数被忽略而不是报错——把场景拖到最前
 *    是常见操作，为此弹一个校验错误只会碍事。
 */
import type { Doc, Scene, TransitionKind } from "@repo/schema";

/** 一个活跃的转场窗口 */
export interface TransitionWindow {
  /** 进入哪一幕（= 有转场的这一幕的下标） */
  readonly sceneIndex: number;
  /** 上一幕的下标（恒为 `sceneIndex - 1`，显式给出来避免每个调用方再减一次） */
  readonly fromIndex: number;
  /** 上一幕定格的局部时间（上一幕时长 − 1，即它最后一毫秒的可见帧） */
  readonly fromLocalT: number;
  readonly kind: Exclude<TransitionKind, "none">;
  /**
   * 0–1（**左闭右开**：`localT === durationMs` 这一帧不算转场，见 `transitionAt`）。
   * 进度 = `localT / durationMs`，线性，不做 easing——让它可以被断言成数字。
   */
  readonly progress: number;
  /** 转场总时长（毫秒），供调用方做动画级判断 */
  readonly durationMs: number;
}

/**
 * 这一刻是否在转场里。
 *
 * 边界口径：
 * - `localT < durationMs` 才算在转场里。`localT === durationMs` 时 progress 恰好 1、
 *   画面与新场景单独渲染完全一致，此时返回 null 反而少一层合成（少一次双树渲染）。
 * - 进度**不**做 easing：线性。转场时长短（0.2–2s），曲线差异看不出来，而线性让
 *   `progress = localT / d` 这个等式可以被断言成数字。
 *
 * @param localT 场景内局部毫秒（调用方从 `locateFrame` 拿）
 */
export function transitionAt(
  doc: Doc,
  sceneIndex: number,
  localT: number,
): TransitionWindow | null {
  // 第一幕没有上一幕；下标越界时静默返回 null——调用方已经拿到了一个不存在的场景，
  // 这里再抛错只会把上一层的错误信息淹没掉。
  if (sceneIndex <= 0 || sceneIndex >= doc.scenes.length) return null;
  const scene: Scene | undefined = doc.scenes[sceneIndex];
  if (scene === undefined) return null;
  const transition = scene.transition;
  if (transition === undefined || transition.kind === "none") return null;
  if (!Number.isFinite(localT) || localT < 0) return null;
  if (localT >= transition.durationMs) return null;

  return {
    sceneIndex,
    fromIndex: sceneIndex - 1,
    fromLocalT: Math.max(0, (doc.scenes[sceneIndex - 1]?.duration ?? 0) - 1),
    kind: transition.kind,
    progress: localT / transition.durationMs,
    durationMs: transition.durationMs,
  };
}
