/**
 * 全仓通用的标量约束。所有模型都从这里取，禁止各文件各写一套正则或范围。
 */
import { z } from "zod";

/** 文档内唯一标识：字母、数字、下划线、短横线，长度 1–64 */
export const Id = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/, "id 只能使用字母、数字、下划线与短横线");

/** 时间一律整数毫秒，不允许浮点与负数 */
export const Milliseconds = z.number().int().min(0);

/** 坐标、尺寸、透明度统一用 0–1 相对值，换分辨率不产生像素漂移 */
export const Ratio = z.number().min(0).max(1);

/** #RGB / #RRGGBB / #RRGGBBAA */
export const HexColor = z
  .string()
  .regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/, "颜色需为 #RGB 或 #RRGGBB 形式");

export const Easing = z.enum([
  "linear",
  "easeIn",
  "easeOut",
  "easeInOut",
  "spring",
]);

/** 元素在画布上的几何：位置与尺寸都是相对值，rotation 用角度 */
export const Transform = z.strictObject({
  x: Ratio,
  y: Ratio,
  width: z.number().min(0.001).max(1),
  height: z.number().min(0.001).max(1),
  rotation: z.number().min(-360).max(360).default(0),
});

/** 元素的出现区间：start 相对场景起点，duration 为持续时长 */
export const Timing = z.strictObject({
  start: Milliseconds,
  duration: Milliseconds.min(1),
});

// 几何与时间的推导类型：renderer / editor-core 只取类型时要的是这两个，
// 不在各自包里再写一份形状（两份定义必然漂移）。
export type Transform = z.infer<typeof Transform>;
export type Timing = z.infer<typeof Timing>;

/**
 * 可动画属性枚举。`AnimationTrack.property` 与 `element-spec` 的 `FieldSpec.animatable`
 * 都从这里取，避免字面量在两处各写一份而漂移（见 CHG-007）。
 * 其中 `scale` 不对应 `Transform` 字段，由 engine 求值时按等比缩放派生；
 * `wipe` / `reveal` 同样没有对应字段，只有动画覆盖表能提供（T54）。
 */
export const AnimatableProperty = z.enum([
  "x",
  "y",
  "width",
  "height",
  "rotation",
  "opacity",
  "scale",
  /**
   * 擦除进度 0–1（T54）。0 = 完全没露出来，1 = 完整。渲染侧翻译成
   * `clip-path: inset(0 (1-p)·100% 0 0)`——从左往右揭开。
   *
   * 为什么进这个枚举：它就是一个随时间变化的数，与 opacity 一样是"给渲染器的
   * 覆盖量"，进枚举之后关键帧、缓动、预设、撤销全都不用另造一套。代价是它不对应
   * `Element` 上的任何字段（同 `scale`），只能由动画覆盖表提供，元素静态值里没有它。
   */
  "wipe",
  /**
   * 逐字显示进度 0–1（T54）。只对文字元素有意义：0 = 一个字都不显示，1 = 全部。
   * 渲染侧按 `round(text.length · p)` 取前 n 个字。
   */
  "reveal",
]);

export type AnimatableProperty = z.infer<typeof AnimatableProperty>;
