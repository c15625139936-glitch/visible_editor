/**
 * 元素规格契约（对应 docs/技术方案/02-元素扩展点技术方案.md 第 5 节）。
 *
 * 这里是"每种元素有哪些可设参数、默认值是什么、有哪些能力"的**唯一**声明层：
 * 属性面板由 fields 生成，画布/播放页由 capabilities 判定交互能力，
 * 关键帧命令由 animatable 判定能否打点。schema 不认识这些语义，
 * renderer / editor-ui 不得再抄一份份字段定义（否则会出现第二套真相源）。
 *
 * 硬约束（02 第 3 节 C1/C2/C6，import 口径见 CHG-018）：
 * - 零 React / 零 DOM。允许 **value-import `@repo/schema`**（`Element.safeParse`、
 *   `AnimatableProperty.options`、shape 探测都要拿运行时的 schema 实例，`import type` 不够），
 *   但**禁止 import zod 本身**：`@repo/schema` 是唯一 zod 门面，两处各自 import 会造出
 *   双实例 / 双版本，`instanceof` 判定失效、`unwrap()` 行为随版本漂移。
 * - animatable 只能取 schema 已登记的枚举，禁止在此重复字面量
 */
import type { AnimatableProperty, Element } from "@repo/schema";

/**
 * 控件种类是封闭枚举：每加一种，属性面板必须能渲染它，否则门禁失败（见 02 第 11 节）。
 * 新控件先改 02 的映射表，再在 editor-ui 实现，最后加到这里。
 */
export type FieldControl =
  | "number"
  | "slider"
  | "text"
  | "textarea"
  | "color"
  | "select"
  | "switch"
  | "asset";

/** 分组决定面板的折叠区与顺序；不在 spec 里写"排第几"。 */
export type FieldGroup =
  | "layout"
  | "content"
  | "appearance"
  | "media"
  | "behavior"
  | "advanced";

/** 展示单位后缀；仅作 UI 提示，不影响数值语义。 */
export type FieldUnit = "px" | "ms" | "%" | "deg" | "×";

/** select 的候选项；constraints.options 必须覆盖 schema 枚举全部成员（门禁 G3）。 */
export interface FieldOption {
  label: string;
  value: string | number;
}

/** 数值/文本约束；与 schema 的对齐由一致性门禁（X09）保证，此处只描述 UI 输入边界。 */
export interface FieldConstraints {
  min?: number;
  max?: number;
  step?: number;
  /** 文本最大长度，与 schema 的 max 对齐 */
  maxLength?: number;
  /** select 的候选值 */
  options?: readonly FieldOption[];
}

/** control 为 "asset" 时的素材描述；只产 URL，上传/预览属 data 包职责。 */
export interface FieldAsset {
  kind: "image" | "video" | "audio";
  accept: readonly string[];
}

/** 单个可设参数的描述。key 是点分路径（最多两层，例如 "style.fontSize"）。 */
export interface FieldSpec {
  key: string;
  label: string;
  control: FieldControl;
  group: FieldGroup;
  /** 面板里的补充说明，一句话，不写实现细节 */
  hint?: string;
  unit?: FieldUnit;
  /**
   * 只在满足条件时显示；只影响 UI 显示，不清数据。
   * 数据清理属于 editor-core 命令职责，不允许 spec 侧写。
   */
  when?: (element: Element) => boolean;
  constraints?: FieldConstraints;
  /** 可动画时填 schema 的动画属性名；不填即不可打关键帧。 */
  animatable?: AnimatableProperty;
  /** control === "asset" 时必填。 */
  asset?: FieldAsset;
  /** true 表示该字段不参与"未设置"判定，删除元素后不保留。 */
  required?: boolean;
}

/** 元素与编辑器交互能力的开关；renderer 与 editor-ui 各自消费，不允许在视图里再判类型。 */
export interface ElementCapability {
  /** 能否拖拽改尺寸 */
  resizable: boolean;
  /** 能否旋转 */
  rotatable: boolean;
  /** 能否双击进入文字编辑 */
  textEditable: boolean;
  /** 能否在时间轴上改出现区间 */
  timingEditable: boolean;
  /** 能否作为其它元素的子节点（一期仅 group 用，元素本身不支持嵌套） */
  nestable: boolean;
  /**
   * 缩放时是否默认保持长宽比（T51，PRD E-02「默认等比缩放可解锁拉伸」）。
   *
   * 放在 capabilities 而不是在画布层写 `element.type === "image"`：视图层不许按
   * 元素种类分支（canvas 目录有 grep 门禁盯着）。图片/视频这类"内容有固有构图"的
   * 元素该锁，形状与文字不该锁。
   */
  aspectLock?: boolean;
  /** 能否框内裁剪（T52，PRD E-02）。有 `crop` 字段的元素才可以。 */
  croppable?: boolean;
}

/**
 * `Omit<T, "id">` 在 T 为联合类型时只会保留共同键，会丢失元素自己的字段。
 * 用条件类型分发一次，让每个元素分支各自去掉 id。
 */
type WithoutId<T> = T extends unknown ? Omit<T, "id"> : never;

/**
 * 一种元素的完整规格。默认实例工厂 createDefault() 与字段默认值是同一个真相源的两面：
 * 默认值写在工厂里，FieldSpec 只描述"怎么改"（见 02 第 5.2 节的说明）。
 */
export interface ElementSpec<T extends Element = Element> {
  type: T["type"];
  /** 插入菜单里的名字，如"文字" */
  label: string;
  /** 新建时的默认相对尺寸，0–1，基于画布宽 */
  defaultSize: { width: number; height: number };
  capabilities: ElementCapability;
  fields: readonly FieldSpec[];
  /** 默认实例：必须能直接通过 schema 校验（不含 id，由调用方补） */
  createDefault(): WithoutId<T>;
}
