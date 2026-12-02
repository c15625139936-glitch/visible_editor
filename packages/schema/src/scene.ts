/**
 * 场景 = 一张画布 + 一段时间。跨字段约束（元素不能超出场景时长、
 * 动画指向必须存在的元素）都写成 superRefine，不手写 isValid 函数。
 */
import { z } from "zod";
import { HexColor, Id, Milliseconds } from "./common";
import { LIMITS } from "./constants";
import { AnimationTrack, Element } from "./element";

/** 全局轨上的音频片段（背景音乐、旁白） */
export const AudioCue = z.strictObject({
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
