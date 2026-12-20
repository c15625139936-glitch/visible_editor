/**
 * 播放页 / 导出共用的转场输入装配（PRD A-05）。
 *
 * 只有一件事：把 engine 的"这一刻在转场里吗、进度多少"（`transitionAt`）翻成
 * renderer 的 `TransitionInput`（含上一幕定格终帧的快照）。
 *
 * 为什么单独成文件而不是写两遍：播放页画面与导出帧是两条不同的调用路径
 * （`SceneRenderer` 直挂 vs `resolveFrame` + 离线光栅化），但转场的**语义**必须只有
 * 一份——两处各拼一次 `fromSnapshot`，迟早出现"播放时上一幕是终帧、导出时是首帧"。
 */
import { resolveScene, transitionAt } from "@repo/engine";
import type { TransitionInput } from "@repo/renderer";
import type { Doc } from "@repo/schema";

/**
 * 求这一刻的转场输入；不在转场窗口内返回 `null`。
 *
 * 上一幕的快照取**它自己的终帧**（`localT = duration`）：`resolveScene` 对
 * `localT >= duration` 的元素按"区间末端"求值，正好是观众上一眼看到的最后一帧。
 */
export function buildTransitionInput(
  doc: Doc,
  sceneIndex: number,
  localT: number,
): TransitionInput | null {
  const window = transitionAt(doc, sceneIndex, localT);
  if (window === null) return null;
  const fromScene = doc.scenes[window.fromIndex];
  if (fromScene === undefined) return null;
  return {
    kind: window.kind,
    progress: window.progress,
    fromScene,
    fromSnapshot: resolveScene(fromScene, window.fromLocalT),
  };
}
