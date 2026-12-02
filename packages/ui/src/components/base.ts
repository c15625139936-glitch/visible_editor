/**
 * 七个原语共享的形状与外观（T08）。
 *
 * 刻意只做三件事：尺寸档、三态（受控由各自组件表达）、以及"令牌 → 样式"的映射。
 * 不放校验、不放格式化、不放任何业务语义：面板该不该禁用某个字段、
 * 值合不合法，都由 editor-ui / element-spec 决定，原语只负责把它画出来。
 *
 * 样式一律指到 `var(--...)`，本文件不出现色值与像素字面量（T08 约定 4）；
 * 唯一的字面量来源是 tokens.css。
 */
import type { CSSProperties } from "react";
import { cn } from "../cn";

/** 尺寸档；`md` 是默认档 */
export type UiSize = "sm" | "md";

/** 三态里除"受控值"之外的那两态 + 尺寸 + 面板要用的最小 DOM 属性，七个原语共用。
 *  其余 DOM 透传一概不开：多开一个 `...rest` 就多一条绕过受控约束的路。
 */
export interface UiStateProps {
  /** 写成 `boolean | undefined` 是全仓 exactOptionalPropertyTypes 打开的结果：
   *  调用方常把"可能没有"的值直接转下来，不给 `| undefined` 就得在面板里补一层判断 */
  disabled?: boolean | undefined;
  invalid?: boolean | undefined;
  size?: UiSize | undefined;
  id?: string | undefined;
  name?: string | undefined;
  "aria-label"?: string | undefined;
  "aria-describedby"?: string | undefined;
}

/** 组件内部统一按"已经定档"的 size 处理，缺档只在这里出现一次 */
export const DEFAULT_SIZE: UiSize = "md";

/**
 * 类名合同：`ui-<name>` 恒定存在，sm 追加 `ui-<name>--sm`。
 * 默认档不带后缀——否则消费方覆盖样式时要写两份选择器，而 md 本来就是基线。
 */
export function controlClass(name: string, size: UiSize): string {
  return cn(`ui-${name}`, size === "sm" && `ui-${name}--sm`);
}

const PADDING_INLINE: Record<UiSize, string> = {
  sm: "var(--space-2)",
  md: "var(--space-3)",
};

const PADDING_BLOCK: Record<UiSize, string> = {
  sm: "var(--space-1)",
  md: "var(--space-2)",
};

const FONT_SIZE: Record<UiSize, string> = {
  sm: "var(--font-size-sm)",
  md: "var(--font-size-md)",
};

/**
 * 输入类原语（Input / Textarea / Select / NumberInput / Color 的文本框 /
 * Slider 的回显框）共用的外观。
 *
 * 禁用态换配色而不是降透明度：透明度会连带把文本也变淡，
 * 面板里读不清当前填的是什么值；`invalid` 只改边框色，
 * 附带 `aria-invalid` 由调用方渲染到元素上（这里管不到）。
 *
 * 不写 `outline: none`：默认焦点环是无障碍的兜底，去掉它就得靠 CSS 补回来，
 * 而本期的类名合同已经是宿主样式的入口。
 */
export function fieldStyle(size: UiSize, invalid: boolean, disabled: boolean): CSSProperties {
  return {
    boxSizing: "border-box",
    fontFamily: "var(--font-family-ui)",
    fontSize: FONT_SIZE[size],
    lineHeight: "var(--font-line-height-tight)",
    color: disabled ? "var(--color-text-disabled)" : "var(--color-text)",
    backgroundColor: disabled ? "var(--color-bg-disabled)" : "var(--color-bg)",
    borderStyle: "solid",
    borderWidth: "var(--border-width)",
    borderColor: invalid ? "var(--color-border-invalid)" : "var(--color-border)",
    borderRadius: "var(--radius-md)",
    paddingInline: PADDING_INLINE[size],
    paddingBlock: PADDING_BLOCK[size],
    cursor: disabled ? "not-allowed" : undefined,
  };
}

/** 尺寸档解析：`undefined` 与显式传的默认档走同一条路 */
export function resolveSize(size: UiSize | undefined): UiSize {
  return size ?? DEFAULT_SIZE;
}

/**
 * 尺寸档 → 字号令牌。
 *
 * `input[type=range]` 没有文本，但 Chrome 会让它的轨道与拇指跟着 font-size 缩放，
 * 所以 sm 档也得给它字号。单独开一个取值函数，是为了不让 Slider
 * 再写一份 `FONT_SIZE` 这张表（两份档位表必然漂移）。
 */
export function fontSizeToken(size: UiSize): string {
  return FONT_SIZE[size];
}
