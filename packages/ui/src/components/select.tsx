/**
 * Select（T08 原子层）。
 *
 * 原生 `<select>`，不造下拉列表：原生控件自带键盘操作、移动端滚轮选择与
 * 可访问语义，自己写一遍只会在这些点上输。
 *
 * `options` 是本期唯一比"统一 props"多出来的入参——下拉框没有备选项就无法成立，
 * 而备选集合来自 element-spec 的 `FieldSpec.options`，由面板生成器传进来（X08）。
 * 原语不猜、也不自己生成候选。
 */
import type { ChangeEvent, ReactNode } from "react";
import { controlClass, fieldStyle, resolveSize, type UiStateProps } from "./base";

/** 一条候选。与 element-spec 的 FieldOption 形状一致，刻意不 import：ui 不吃文档语义类型 */
export interface SelectOption {
  value: string;
  label: string;
}

export interface SelectProps extends UiStateProps {
  /** 当前值。不在 options 里时浏览器回落到第一项显示，但 onValueChange 不会被触发 */
  value: string;
  options: readonly SelectOption[];
  onValueChange: (value: string) => void;
}

export function Select(props: SelectProps): ReactNode {
  const { value, options, onValueChange, disabled, invalid, size, id, name } = props;
  const ariaLabel = props["aria-label"];
  const ariaDescribedBy = props["aria-describedby"];
  const resolved = resolveSize(size);
  const isInvalid = invalid ?? false;
  const isDisabled = disabled ?? false;

  return (
    <select
      data-role="ui-select"
      className={controlClass("select", resolved)}
      id={id}
      name={name}
      value={value}
      disabled={disabled}
      aria-label={ariaLabel}
      aria-invalid={isInvalid ? true : undefined}
      aria-describedby={ariaDescribedBy}
      style={fieldStyle(resolved, isInvalid, isDisabled)}
      onChange={(event: ChangeEvent<HTMLSelectElement>) => {
        onValueChange(event.target.value);
      }}
    >
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}
