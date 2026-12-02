/**
 * 画布上的可视元素。用 discriminatedUnion 按 type 分支，
 * 新增元素类型时只需追加一个成员，消费侧的 switch 会漏掉未处理的分支。
 */
import { z } from "zod";
import { AnimatableProperty, Easing, HexColor, Id, Milliseconds, Timing, Transform } from "./common";

const baseFields = {
  id: Id,
  name: z.string().min(1).max(120).optional(),
  transform: Transform,
  opacity: z.number().min(0).max(1).default(1),
  zIndex: z.number().int().min(0).max(10000).default(0),
  timing: Timing,
  locked: z.boolean().default(false),
};

const TextStyle = z.strictObject({
  fontSize: z.number().min(8).max(512),
  fontFamily: z.string().min(1).max(200).default("system-ui"),
  fontWeight: z
    .union([z.literal(400), z.literal(500), z.literal(600), z.literal(700)])
    .default(400),
  color: HexColor.default("#111111"),
  align: z.enum(["left", "center", "right"]).default("left"),
  lineHeight: z.number().min(0.8).max(3).default(1.4),
  letterSpacing: z.number().min(-5).max(20).default(0),
});

const TextElement = z.strictObject({
  ...baseFields,
  type: z.literal("text"),
  text: z.string().min(1).max(5000),
  style: TextStyle,
});

const ImageElement = z.strictObject({
  ...baseFields,
  type: z.literal("image"),
  src: z.url(),
  fit: z.enum(["cover", "contain", "fill"]).default("cover"),
  alt: z.string().max(300).optional(),
});

const VideoElement = z.strictObject({
  ...baseFields,
  type: z.literal("video"),
  src: z.url(),
  poster: z.url().optional(),
  fit: z.enum(["cover", "contain", "fill"]).default("cover"),
  muted: z.boolean().default(true),
  loop: z.boolean().default(false),
  volume: z.number().min(0).max(1).default(1),
});

const ShapeElement = z.strictObject({
  ...baseFields,
  type: z.literal("shape"),
  shape: z.enum(["rect", "ellipse", "line"]),
  fill: HexColor.optional(),
  stroke: z
    .strictObject({
      color: HexColor,
      width: z.number().min(0).max(50),
    })
    .optional(),
  radius: z.number().min(0).max(1).default(0),
});

export const Element = z.discriminatedUnion("type", [
  TextElement,
  ImageElement,
  VideoElement,
  ShapeElement,
]);

export type Element = z.infer<typeof Element>;
export type TextElement = z.infer<typeof TextElement>;
export type ImageElement = z.infer<typeof ImageElement>;
export type VideoElement = z.infer<typeof VideoElement>;
export type ShapeElement = z.infer<typeof ShapeElement>;

/** 关键帧：t 为相对元素起点的毫秒偏移 */
export const Keyframe = z.strictObject({
  t: Milliseconds,
  value: z.number(),
  easing: Easing.default("linear"),
});

/** 属性动画轨：一条轨只驱动一个属性，避免同一属性重复驱动 */
export const AnimationTrack = z
  .strictObject({
    targetId: Id,
    // 属性枚举统一从 common 的 AnimatableProperty 取，禁止在此再写字面量联合（CHG-007）
    property: AnimatableProperty,
    keyframes: z.array(Keyframe).min(2).max(200),
  })
  .superRefine((track, ctx) => {
    for (let i = 1; i < track.keyframes.length; i += 1) {
      const prev = track.keyframes[i - 1];
      const cur = track.keyframes[i];
      if (prev === undefined || cur === undefined) continue;
      if (cur.t <= prev.t) {
        ctx.addIssue({
          code: "custom",
          message: `关键帧时间必须严格递增：第 ${i + 1} 帧 (${cur.t}ms) 不晚于第 ${i} 帧 (${prev.t}ms)`,
          path: ["keyframes", i, "t"],
        });
      }
    }
  });

export type AnimationTrack = z.infer<typeof AnimationTrack>;
