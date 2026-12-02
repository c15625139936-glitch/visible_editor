/**
 * Switch（T08 原子层）。
 *
 * 形态是 `<button role="switch" aria-checked>`，不是 `input[type=checkbox]`：
 * 这批原语服务的是属性面板，值由 store 持有，不进 form 提交；
 * 而 role="switch" 需要的"按下切换 + Space/Enter 原生可用"正好是 button 免费给的，
 * 换成 checkbox 反倒要自己画滑块并处理 label 关联。
 *
 * `value` 是布尔而不是"选中与否"的字符串：三态里那条"受控"在这里就是开/关。
 * 滑块 `<span>` 纯装饰，`aria-hidden` 掉，可访问名只来自 `aria-label` 或外层 label。
 */
import type { ReactNode } from "react";
import { controlClass, resolveSize, type UiSize, type UiStateProps } from "./base";

export interface SwitchProps extends UiStateProps {
  value: boolean;
  onValueChange: (value: boolean) => void;
}

/** 轨道与滑块全部由 --space-* 组合：宽 = 高的两倍，行程 = 高，滑块 = 高减去两侧留白 */
const TRACK: Record<UiSize, { height: string; width: string; thumb: string; travel: string }> = {
  sm: {
    height: "var(--space-4)",
    width: "calc(var(--space-4) * 2)",
    thumb: "calc(var(--space-4) - var(--space-1) * 2)",
    travel: "var(--space-4)",
  },
  md: {
    height: "var(--space-5)",
    width: "calc(var(--space-5) * 2)",
    thumb: "calc(var(--space-5) - var(--space-1) * 2)",
    travel: "var(--space-5)",
  },
};

export function Switch(props: SwitchProps): ReactNode {
  const { value, onValueChange, disabled, invalid, size, id, name } = props;
  const ariaLabel = props["aria-label"];
  const ariaDescribedBy = props["aria-describedby"];
  const resolved = resolveSize(size);
  const isInvalid = invalid ?? false;
  const isDisabled = disabled ?? false;
  const track = TRACK[resolved];

  const trackStyle = {
    boxSizing: "border-box" as const,
    display: "inline-flex",
    alignItems: "center",
    flexShrink: 0,
    width: track.width,
    height: track.height,
    padding: "var(--space-1)",
    borderRadius: "var(--radius-full)",
    backgroundColor: isDisabled
      ? "var(--color-bg-disabled)"
      : value
        ? "var(--color-accent)"
        : "var(--color-bg-surface)",
    borderStyle: "solid" as const,
    borderWidth: "var(--border-width)",
    borderColor: isInvalid
      ? "var(--color-border-invalid)"
      : isDisabled
        ? "var(--color-border)"
        : "var(--color-border-strong)",
    cursor: isDisabled ? ("not-allowed" as const) : ("pointer" as const),
  };

  const thumbStyle = {
    display: "block",
    width: track.thumb,
    height: track.thumb,
    borderRadius: "var(--radius-full)",
    backgroundColor: value ? "var(--color-accent-contrast)" : "var(--color-text-muted)",
    // 位移用 transform，不碰布局：切换时不引起面板重排
    transform: value ? `translateX(${track.travel})` : "none",
  };

  return (
    <button
      data-role="ui-switch"
      data-checked={value ? "true" : "false"}
      className={controlClass("switch", resolved)}
      type="button"
      role="switch"
      id={id}
      name={name}
      aria-checked={value}
      disabled={disabled}
      aria-label={ariaLabel}
      aria-invalid={isInvalid ? true : undefined}
      aria-describedby={ariaDescribedBy}
      style={trackStyle}
      onClick={() => {
        onValueChange(!value);
      }}
    >
      <span aria-hidden="true" className="ui-switch-thumb" style={thumbStyle} />
    </button>
  );
}
