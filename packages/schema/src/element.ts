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
  /**
   * 作者主动隐藏（T49，PRD E-01「隐藏」）。
   *
   * 与 `timing` 决定的"此刻不在时间区间内"是两件事：那是**播放**语义，
   * 这是**作者意图**——隐藏的元素在编辑画布、翻页演示、连续播放、导出视频里
   * 一律不出现，但它仍然留在文档里，可以随时取消隐藏。
   * 为什么是 optional 而不是 `.default(false)`：这个仓里 `Element` 字面量
   * 有 20 多处（引擎/渲染器/e2e 夹具都在手写），默认值会把类型推成必填，
   * 每处夹具都要补一个恒为 false 的键——为了一个"没写就是没隐藏"的语义，
   * 去改二十多个夹具不划算。所以取 optional，消费侧一律读 `=== true` / `!`，
   * "键缺席"与"false"从此等价，老文档不需要迁移脚本。
   */
  hidden: z.boolean().optional(),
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

/**
 * 图片的静态视觉（T50，PRD E-02「圆角、边框、亮度/对比/饱和度」）。
 *
 * 四个字段全部 **optional 且平铺**，不用 `border: {...}` 这种嵌套对象，理由是嵌套一旦
 * optional，Inspector 改其中一个子项就要"先把父对象造出来"，而 `setFieldValue` 只认
 * 已存在的路径——用户会得到一个点不动的控件。平铺之后每个键都是独立路径，
 * 写哪个都不牵动别的键，缺省值由渲染侧兜（`?? 0` / `?? 1`）。
 *
 * 缺省语义：没写 = 没有圆角、没有边框、滤镜为恒等（1），所以老文档渲染不变。
 */
const IMAGE_RADIUS = z.number().min(0).max(0.5);
const IMAGE_BORDER_WIDTH = z.number().min(0).max(50);
/** 滤镜系数：1 = 原样，0 = 全黑/全灰，2 = 加倍 */
const IMAGE_FILTER_FACTOR = z.number().min(0).max(2);

/**
 * 框内裁剪窗口（E-02 第四项）：**原图归一化坐标**里的可见矩形，`x/y/width/height` 都是 0–1。
 *
 * 存"看原图哪一块"而不是存"放大了多少"：放大倍数与位移会随元素尺寸变化而失效，
 * 而源矩形与元素尺寸无关——同一份裁剪贴到任何尺寸的框里都对。
 * `x + width` / `y + height` 必须 ≤ 1（不能裁到图外），留 1e-6 容差吃掉浮点抖动。
 */
export const CROP_MIN_SIZE = 0.02;
const CROP_EPS = 1e-6;
export const CropRect = z
  .strictObject({
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    width: z.number().min(CROP_MIN_SIZE).max(1),
    height: z.number().min(CROP_MIN_SIZE).max(1),
  })
  .refine((crop) => crop.x + crop.width <= 1 + CROP_EPS && crop.y + crop.height <= 1 + CROP_EPS, {
    message: "裁剪窗口超出原图范围：x + width 与 y + height 都必须 ≤ 1",
  });
export type CropRect = z.infer<typeof CropRect>;

const ImageElement = z.strictObject({
  ...baseFields,
  type: z.literal("image"),
  src: z.url(),
  fit: z.enum(["cover", "contain", "fill"]).default("cover"),
  alt: z.string().max(300).optional(),
  /** 圆角：相对**短边**的比例（0.5 即胶囊/正圆），与 shape.radius 同一口径 */
  radius: IMAGE_RADIUS.optional(),
  borderWidth: IMAGE_BORDER_WIDTH.optional(),
  borderColor: HexColor.optional(),
  brightness: IMAGE_FILTER_FACTOR.optional(),
  contrast: IMAGE_FILTER_FACTOR.optional(),
  saturation: IMAGE_FILTER_FACTOR.optional(),
  /** 框内裁剪：只看原图的这一块；缺省 = 整图 */
  crop: CropRect.optional(),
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
