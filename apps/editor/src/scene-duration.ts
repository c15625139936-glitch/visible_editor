/**
 * 场景时长自动模式（`T-06`）的纯计划层。
 *
 * PRD：**"自动模式取内部最晚退场时间加 0.3s 尾白；手动模式可拉长压短。"**
 *
 * 这一层只回答"这一幕的时长**应该**是多少"，命令由调用方发：`scene.trim` 把
 * `duration` 改成算出来的值。为什么不直接改 doc：`applyDocCommands` 才有历史栈，
 * 绕过它改时长会出现"撤销一次，画面回来了但时长没回来"。
 */
import type { DocCommand } from "@repo/editor-core";
import { LIMITS } from "@repo/schema";
import type { Doc, Scene } from "@repo/schema";

/** 自动模式的尾白：0.3s（PRD 原文）。留白不是审美，是让最后一帧不被切在边界上。 */
export const AUTO_TAIL_MS = 300;

/**
 * 内容的最晚退场时刻：元素退场与非循环音频结尾取最大。
 *
 * 循环音频不算：`loop: true` 的条本身就是"无限长"，任何有限时长都不是它的边界，
 * 拿它算会把场景永远顶到上限。
 * 隐藏元素也算：`hidden` 只是画布上不显示，它仍然占一条时间（解除隐藏后就要能看见）。
 */
export function contentEndMs(scene: Scene): number {
  let end = 0;
  for (const element of scene.elements) {
    end = Math.max(end, element.timing.start + element.timing.duration);
  }
  for (const cue of scene.audio) {
    if (cue.loop) continue;
    end = Math.max(end, cue.start + cue.duration);
  }
  return end;
}

/** 自动模式下的时长：内容结束 + 尾白，再夹进场景时长的合法区间 */
export function autoDurationMs(scene: Scene): number {
  const raw = contentEndMs(scene) + AUTO_TAIL_MS;
  return Math.max(LIMITS.minSceneMs, Math.min(Math.round(raw), LIMITS.maxSceneMs));
}

/**
 * 给所有自动场景算出需要的 `scene.trim`。已经是目标值的场景不发命令——
 * 这条会在**每次**命令落地后自动跑一遍，多发一条同值命令等于每次编辑都多一步历史。
 */
export function planAutoDurations(doc: Doc): DocCommand[] {
  const commands: DocCommand[] = [];
  for (const scene of doc.scenes) {
    if ((scene.durationMode ?? "manual") !== "auto") continue;
    const target = autoDurationMs(scene);
    if (target === scene.duration) continue;
    commands.push({ kind: "scene.trim", sceneId: scene.id, durationMs: target });
  }
  return commands;
}

/**
 * 手动压短时的"二次确认"文案（PRD："压短时超出部分裁切并二次确认"）。
 *
 * 返回 `null` = 无需确认：加长、或不涉及任何裁切。有裁切时点名被裁的元素数量，
 * 因为"我拖了一下右缘"和"我把三个元素的退场切掉了"是两种不同量级的后果。
 *
 * 起点越界（`start >= next`）的元素不在这里算：那种情况 `scene.trim` 会直接拒，
 * 拒绝信息里点名更准，不需要先弹一个"能不能裁"的确认再报错。
 */
export function manualTrimConfirmText(scene: Scene, nextMs: number): string | null {
  let trimmed = 0;
  for (const element of scene.elements) {
    const end = element.timing.start + element.timing.duration;
    if (element.timing.start < nextMs && end > nextMs) trimmed += 1;
  }
  for (const cue of scene.audio) {
    if (cue.loop) continue;
    if (cue.start < nextMs && cue.start + cue.duration > nextMs) trimmed += 1;
  }
  if (trimmed === 0) return null;
  return `把这一幕压到 ${String(nextMs)}ms 会裁掉 ${String(trimmed)} 条内容的尾部（元素退场被截短、非循环音频被剪断），且无法只还原时长。继续吗？`;
}
