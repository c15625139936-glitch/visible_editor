/**
 * 画布上的可视元素。用 discriminatedUnion 按 type 分支，
 * 新增元素类型时只需追加一个成员，消费侧的 switch 会漏掉未处理的分支。
 */
import { z } from "zod";
import { AnimatableProperty, Easing, HexColor, Id, Milliseconds, Timing, Transform } from "./common";

/**
 * 强调动画预设（`A-03`）：元素**在场期间反复**做的动作，与"进来一次/出去一次"的
 * 入场退场正交。
 *
 * 为什么它是元素上的一个字段，而不是一条关键帧轨：
 *
 * - 关键帧是**绝对时间表**（`t` 是相对元素起点的毫秒偏移），"一直重复"没有天然的
 *   终止点；硬要用关键帧拼，就得按当前时长铺满几十帧，元素一改长就停在半路。
 *   而强调的语义恰恰是"填满在场期"——它必须跟着时长走，所以只能是一个声明。
 * - 它与入场/退场会**同时**作用于同一个属性（淡入淡出改 opacity、脉冲改 scale），
 *   关键帧模型里一个 (元素, 属性) 只能有一条轨，两者会互相顶掉。作为独立字段，
 *   引擎求值时按"轨的值 × 强调的调制"叠上去，两者可以共存。
 *
 * 因此强调不产生命令 `animation.*`，也不出现在关键帧编辑器里：它的时间只有
 * 周期一个参数，而且周期由预设固定（见 `packages/engine/src/resolve.ts`）。
 */
export const EmphasisPreset = z.enum(["pulse", "shake", "blink", "float"]);
export type EmphasisPreset = z.infer<typeof EmphasisPreset>;

const baseFields = {
  id: Id,
  name: z.string().min(1).max(120).optional(),
  transform: Transform,
  opacity: z.number().min(0).max(1).default(1),
  zIndex: z.number().int().min(0).max(10000).default(0),
  timing: Timing,
  locked: z.boolean().default(false),
  /** 强调动画（`A-03`）；缺席 = 不动。取值见上方的 `EmphasisPreset` */
  emphasis: EmphasisPreset.optional(),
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
  /**
   * 整块下划线（E-03）。optional 而非 `.default(false)`：老文档解析后不该凭空多出一个键。
   */
  underline: z.boolean().optional(),
  /**
   * 随内容撑高（E-03）：勾上后文字不再被框裁掉，向下继续排。
   * 与 `hidden` 同一取舍——optional，缺席等于关。
   */
  autoHeight: z.boolean().optional(),
});

/** 分段上限：50 段足够覆盖"标题 + 几段正文"，再多就是该拆成多个文字元素 */
export const TEXT_RUNS_MAX = 50;
/** 单段字符上限，与 `text` 的 5000 同一量级，段数 × 段长由 Doc 的总长校验兜住 */
export const TEXT_RUN_MAX_CHARS = 5000;

/**
 * 富文本分段（E-03）。**白名单字段**，逐项平铺。
 *
 * 为什么不存 HTML 字符串：渲染侧就不能有"把这段当 HTML 塞进 innerHTML"的入口。
 * 这里只认五个键，`strictObject` 直接拒掉多余键（`href` / `onclick` / `style` 都进不来），
 * 渲染器再按同一张名单收一次，两道闸之间没有任何可以注入的缝隙。
 *
 * 为什么是 `bold: boolean` 而不是 `fontWeight: 400|500…`：段内只需要"强调/不强调"，
 * 具体的 700 由渲染器从元素级 `style.fontWeight` 推——否则用户把整块调成粗体时，
 * 段级显式的 400 会把整块"顶回去"，看起来像开关失灵。
 */
const TextRun = z.strictObject({
  text: z.string().min(1).max(TEXT_RUN_MAX_CHARS),
  bold: z.boolean().optional(),
  italic: z.boolean().optional(),
  underline: z.boolean().optional(),
  color: HexColor.optional(),
});

const TextElement = z.strictObject({
  ...baseFields,
  type: z.literal("text"),
  text: z.string().min(1).max(5000),
  /**
   * 富文本分段。缺席 = 整段一种样式（老文档零迁移）。
   *
   * **`text` 是 `runs` 的拼接**，这条不变量由 `Doc.superRefine` 守（元素自身挂了
   * superRefine 就退化成 ZodEffects，discriminatedUnion 编不过）。写成"两份数据"
   * 而不是"只留 runs + 读时拼接"，是因为 `text` 已经被打字机、搜索、e2e 夹具、
   * 元素命中区等十几处按普通字符串消费；把它变成派生值，改动面远大于同步成本。
   */
  runs: z.array(TextRun).min(1).max(TEXT_RUNS_MAX).optional(),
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

/**
 * 播放速率区间（PRD E-04：0.5–2×）。
 *
 * 下限 0.5：再慢就是"逐帧看清"的需求，那不是播放而是导出静帧（P-06）；
 * 上限 2：动漫式 2× 以上会让观众根本读不到画面里的文字，且与"素材内跳点"叠用后
 * 每一跳的跨度大到一个 seek 落不到帧上（池的 ±66ms 容差会退化成永远等不到）。
 */
export const VIDEO_RATE_MIN = 0.5;
export const VIDEO_RATE_MAX = 2;

/**
 * 视频元素（PRD E-04：速率 + 素材内 in/out）。
 *
 * 三个字段全部 **optional 且平铺**，与 image 的裁剪字段同一口径：老文档不写就是
 * 1×、从 0 开始、播到素材结束，渲染与导出结果一模一样，不需要迁移。
 *
 * 语义分工（这套分工是 E-04 能只改字段的原因）：
 * - `rate` 是**素材时间对文档时间**的斜率：元素在时间轴上走了 1000ms，素材前进
 *   `1000 × rate`。所以改速率不需要碰 `timing.duration`——"这段视频占多长"与
 *   "素材播多快"是两个旋钮，作者分别调。
 * - `mediaIn` / `mediaOut` 是**素材内**的毫秒，不是场景内的：`mediaIn` 是播放起点
 *   偏移，`mediaOut` 是"到这里就不画了"的上界（不含）。两者都不改元素的出场时间。
 * - 因此 `timing.duration` 决定了"看得见多久"，`mediaIn + duration × rate` 决定
 *   "素材播到哪"。`mediaOut` 早到就提前变空（显式空白，不是卡住最后一帧），
 *   素材本身比区间短同样变空——这两条都是池既有的"越界判不可画"语义，见
 *   `packages/engine/src/video-pool.ts` 的 §3.2 / §4.4。
 *
 * 为什么不在这里校验 `mediaOut > mediaIn`：`z.strictObject` 一旦挂 `.superRefine`
 * 就退化成 `ZodEffects`，`Element` 的 `discriminatedUnion` 只接受纯对象，整个联合
 * 会编不过。跨字段校验放在 `Doc` 层的 `superRefine`（见 doc.ts），与
 * "元素时间区间落在场景内"那条同一个地方。
 */
const VideoElement = z.strictObject({
  ...baseFields,
  type: z.literal("video"),
  src: z.url(),
  poster: z.url().optional(),
  fit: z.enum(["cover", "contain", "fill"]).default("cover"),
  muted: z.boolean().default(true),
  loop: z.boolean().default(false),
  volume: z.number().min(0).max(1).default(1),
  /** 播放速率，缺省 1；只影响素材推进速度，不影响元素在场时长 */
  rate: z.number().min(VIDEO_RATE_MIN).max(VIDEO_RATE_MAX).optional(),
  /** 素材内起点（毫秒），缺省 0 */
  mediaIn: Milliseconds.optional(),
  /** 素材内终点（毫秒，不含），缺省 = 播到素材结束 */
  mediaOut: Milliseconds.optional(),
});

/**
 * 线性渐变（E-06a）。**只有两个停靠点，且是 `from` / `to` 两个字段而不是数组**。
 *
 * 为什么不是 `stops: [{offset, color}]`：`element-spec` 的 G1 一致性门禁
 * （`consistency.ts` / CHG-018）要把 schema 递归展开成"面板字段点分路径"，
 * 遇到数组或"字符串 | 对象"的混合 union 一律 fail-closed 抛错——它无法把
 * "数组第 0 项"映射成面板上的一行。两色已经覆盖 E-06 的三类用法
 * （色块、分隔、遮罩）；多色停靠点要连带改门禁的展开规则，另起一刀。
 *
 * `angle` 是**人能讲清楚的角度**：0 = 从左到右，顺时针增大，取值 0–359。
 * CSS 的 `0deg` 是"朝上"，所以 `linear-gradient` 里要 +90——这个换算只发生在
 * 渲染器一处（`shape.tsx` 的 `gradientPaint`），schema 里不存 CSS 的实现细节。
 */
export const LinearGradient = z.strictObject({
  // 只有线性一种也用 enum：面板的"渐变类型"下拉要与 schema 的有穷值集合对齐（G2），
  // 而 z.literal 不是有穷值集合；将来加径向只需扩这一个数组
  type: z.enum(["linear"]),
  angle: z.number().int().min(0).max(359).default(0),
  from: HexColor,
  to: HexColor,
});

const ShapeElement = z.strictObject({
  ...baseFields,
  type: z.literal("shape"),
  shape: z.enum(["rect", "ellipse", "line"]),
  /**
   * 填充方式（E-06a）。**缺席 = 纯色**，老文档照旧渲染，不需要迁移。
   *
   * 为什么要有这个开关，而不是"有 `gradient` 就当渐变"：
   * 面板需要一个能表达"关掉渐变"的字段。靠删掉 `gradient` 表达的话，
   * 用户切回纯色再切回来，辛苦调好的角度和两端颜色全丢；撤销栈里也只会留下
   * "删了哪个键"这种说不清楚的记录。
   */
  fillMode: z.enum(["solid", "gradient"]).optional(),
  /** 纯色填充。`fillMode` 为 `gradient` 时留着，好让切回纯色时颜色还在 */
  fill: HexColor.optional(),
  /** 渐变填充；只有 `fillMode === "gradient"` 时才参与绘制 */
  gradient: LinearGradient.optional(),
  stroke: z
    .strictObject({
      color: HexColor,
      width: z.number().min(0).max(50),
    })
    .optional(),
  radius: z.number().min(0).max(1).default(0),
}).superRefine((element, ctx) => {
  // fail-closed：说了要渐变却没有渐变参数，画出来就是一块空白——宁可拒绝写入，
  // 也不留一份"存得进库、显示不出来"的文档。
  if (element.fillMode === "gradient" && element.gradient === undefined) {
    ctx.addIssue({
      code: "custom",
      path: ["gradient"],
      message: "填充方式选了渐变，但缺少 gradient（from / to 两个颜色）",
    });
  }
});

export const Element = z.discriminatedUnion("type", [
  TextElement,
  ImageElement,
  VideoElement,
  ShapeElement,
]);

export type Element = z.infer<typeof Element>;
export type TextElement = z.infer<typeof TextElement>;
/** 富文本单段（`TextElement["runs"]` 的元素） */
export type TextRun = z.infer<typeof TextRun>;
export type ImageElement = z.infer<typeof ImageElement>;
export type VideoElement = z.infer<typeof VideoElement>;
export type ShapeElement = z.infer<typeof ShapeElement>;
export type LinearGradient = z.infer<typeof LinearGradient>;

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
