/**
 * NumberInput（T08 原子层）。
 *
 * 与 Input 的差别只有一处，但很重要：**空串映射成 `null`，不是 `0`**。
 * `Number("")` 与 `Number("   ")` 都等于 0，而 0 在文档里是个合法值
 * （宽高、透明度、角度都能取 0）。清空输入框若被当成"填了 0"写回 schema，
 * 用户看到的是框空了、元素却悄悄变了尺寸——静默改数据比报错难查得多。
 *
 * `step` / `min` / `max` 只做原生属性透传：浏览器据此提示与限制步进，
 * 组件自己**不夹取、不取整、不纠正**。越界值原样交回调用方，
 * 由 schema 校验给出口（20 号规则：zod 是唯一校验层）。
 */
import type { ChangeEvent, ReactNode } from "react";
import { controlClass, fieldStyle, resolveSize, type UiStateProps } from "./base";

export interface NumberInputProps extends UiStateProps {
  /** `null` 表示"此刻没有数"，输入框渲染为空 */
  value: number | null;
  /** 空串与不可解析的半成品输入都给 `null` */
  onValueChange: (value: number | null) => void;
  step?: number | undefined;
  min?: number | undefined;
  max?: number | undefined;
  placeholder?: string | undefined;
}

/**
 * 输入框原始串 → 数值或 null。
 *
 * 内部函数，只为把这条映射单独测住（它是 null/0 之争的唯一落点），
 * index.ts 不导出它。`"-"`、`"1e"` 这类打字中途的半成品解析为 NaN，也归 null。
 */
export function parseNumberInput(raw: string): number | null {
  if (raw.trim() === "") return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

export function NumberInput(props: NumberInputProps): ReactNode {
  const {
    value,
    onValueChange,
    step,
    min,
    max,
    disabled,
    invalid,
    size,
    id,
    name,
    placeholder,
  } = props;
  const ariaLabel = props["aria-label"];
  const ariaDescribedBy = props["aria-describedby"];
  const resolved = resolveSize(size);
  const isInvalid = invalid ?? false;
  const isDisabled = disabled ?? false;

  return (
    <input
      data-role="ui-number-input"
      data-null={value === null ? "true" : undefined}
      className={controlClass("number-input", resolved)}
      type="number"
      id={id}
      name={name}
      value={value === null ? "" : String(value)}
      step={step}
      min={min}
      max={max}
      placeholder={placeholder}
      disabled={disabled}
      aria-label={ariaLabel}
      aria-invalid={isInvalid ? true : undefined}
      aria-describedby={ariaDescribedBy}
      style={fieldStyle(resolved, isInvalid, isDisabled)}
      onChange={(event: ChangeEvent<HTMLInputElement>) => {
        onValueChange(parseNumberInput(event.target.value));
      }}
    />
  );
}
