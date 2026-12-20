/**
 * 场景 = 一张画布 + 一段时间。跨字段约束（元素不能超出场景时长、
 * 动画指向必须存在的元素）都写成 superRefine，不手写 isValid 函数。
 */
import { z } from "zod";
import { HexColor, Id, Milliseconds } from "./common";
import { LIMITS } from "./constants";
import { AnimationTrack, Element } from "./element";

/**
 * 场景转场（PRD A-05）：**进入**这一幕的方式。
 *
 * 存在场景上而不是场景之间的"接缝"上：PPT 的心智就是"这一页的切换效果"，
 * 而场景重排 / 增删时"接缝"是漂移的实体，存接缝必然要处理"删了中间一页，接缝归谁"
 * 这种问题。存场景上，重排只需要重新解释第一幕（第一幕没有前一幕，转场被忽略）。
 */
export const TRANSITION_KINDS = [
  "none",
  "fade",
  "push-left",
  "push-right",
  "push-up",
  "push-down",
  "zoom",
  "wipe",
] as const;

export const TransitionKind = z.enum(TRANSITION_KINDS);
export type TransitionKind = z.infer<typeof TransitionKind>;

/** 转场时长区间（PRD A-05：0.2–2s） */
export const TRANSITION_MIN_MS = 200;
export const TRANSITION_MAX_MS = 2000;

/**
 * 一场转场的全部参数：**只有两样**——怎么切、切多久。
 *
 * 没有 easing / 方向角 / 自定义曲线：转场的观感差异在 200–2000ms 这个尺度上，
 * 曲线差异几乎看不出来，而每多一个参数就多一组"导出与预览必须一致"的组合要验。
 * 需要的方向差异已经由四种 push 覆盖。
 */
export const Transition = z.strictObject({
  kind: TransitionKind,
  durationMs: Milliseconds.min(TRANSITION_MIN_MS).max(TRANSITION_MAX_MS),
});
export type Transition = z.infer<typeof Transition>;

/** 全局轨上的音频片段（背景音乐、旁白） */export const AudioCue = z.strictObject({
  id: Id,
  src: z.url(),
  start: Milliseconds,
  duration: Milliseconds.min(1),
  volume: z.number().min(0).max(1).default(1),
  loop: z.boolean().default(false),
  fadeIn: Milliseconds.default(0),
  fadeOut: Milliseconds.default(0),
});

export const Scene = z
  .strictObject({
    id: Id,
    name: z.string().min(1).max(120),
    duration: Milliseconds.min(LIMITS.minSceneMs).max(LIMITS.maxSceneMs),
    background: HexColor.default("#FFFFFF"),
    elements: z.array(Element).max(LIMITS.elementsPerScene).default([]),
    audio: z.array(AudioCue).max(LIMITS.audioPerScene).default([]),
    animations: z.array(AnimationTrack).max(LIMITS.animationsPerScene).default([]),
    /** 缺席 = 不转场（与 `kind: "none"` 等价，老文档零迁移） */
    transition: Transition.optional(),
  })
  .superRefine((scene, ctx) => {
    const elementIds = new Set<string>();

    scene.elements.forEach((element, index) => {
      if (elementIds.has(element.id)) {
        ctx.addIssue({
          code: "custom",
          message: `场景内元素 id 重复：${element.id}`,
          path: ["elements", index, "id"],
        });
      }
      elementIds.add(element.id);

      const end = element.timing.start + element.timing.duration;
      if (element.timing.start >= scene.duration || end > scene.duration) {
        ctx.addIssue({
          code: "custom",
          message: `元素 ${element.id} 的时间区间 ${element.timing.start}–${end}ms 超出场景时长 ${scene.duration}ms`,
          path: ["elements", index, "timing"],
        });
      }
    });

    const audioIds = new Set<string>();
    scene.audio.forEach((cue, index) => {
      if (audioIds.has(cue.id)) {
        ctx.addIssue({
          code: "custom",
          message: `音频条 id 重复：${cue.id}`,
          path: ["audio", index, "id"],
        });
      }
      audioIds.add(cue.id);

      if (!cue.loop && cue.start + cue.duration > scene.duration) {
        ctx.addIssue({
          code: "custom",
          message: `音频条 ${cue.id} 结束于 ${cue.start + cue.duration}ms，超出场景时长 ${scene.duration}ms`,
          path: ["audio", index, "start"],
        });
      }
    });

    // 转场是"本场景开头的那段重叠"，比场景还长的转场永远播不完，只会把首帧拖成
    // 半透明的一整幕。schema 里两个字段各自合法、合起来不合法，所以在这里判。
    if (scene.transition !== undefined && scene.transition.durationMs > scene.duration) {
      ctx.addIssue({
        code: "custom",
        message: `转场时长 ${scene.transition.durationMs}ms 超过场景时长 ${scene.duration}ms`,
        path: ["transition", "durationMs"],
      });
    }

    scene.animations.forEach((track, index) => {
      if (!elementIds.has(track.targetId)) {
        ctx.addIssue({
          code: "custom",
          message: `动画轨指向不存在的元素：${track.targetId}`,
          path: ["animations", index, "targetId"],
        });
      }
    });
  });

export type Scene = z.infer<typeof Scene>;
export type AudioCue = z.infer<typeof AudioCue>;
