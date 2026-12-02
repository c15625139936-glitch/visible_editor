/**
 * Input（T08 原子层）。
 *
 * 只管三态：受控文本、disabled、invalid。不 trim、不转大小写、不做长度与格式校验——
 * 那些是 element-spec 的 constraints 与 editor-core 命令的职责，
 * 原语里做了就等于开第二套真相源。
 */
import type { ChangeEvent, ReactNode } from "react";
import { controlClass, fieldStyle, resolveSize, type UiStateProps } from "./base";

export interface InputProps extends UiStateProps {
  /** 受控值；没有值传空串，不要传 undefined——React 会把字段降级成非受控 */
  value: string;
  onValueChange: (value: string) => void;
  placeholder?: string | undefined;
}

export function Input(props: InputProps): ReactNode {
  const { value, onValueChange, disabled, invalid, size, id, name, placeholder } = props;
  const ariaLabel = props["aria-label"];
  const ariaDescribedBy = props["aria-describedby"];
  const resolved = resolveSize(size);
  const isInvalid = invalid ?? false;
  const isDisabled = disabled ?? false;

  return (
    <input
      data-role="ui-input"
      className={controlClass("input", resolved)}
      type="text"
      id={id}
      name={name}
      value={value}
      placeholder={placeholder}
      disabled={disabled}
      aria-label={ariaLabel}
      aria-invalid={isInvalid ? true : undefined}
      aria-describedby={ariaDescribedBy}
      style={fieldStyle(resolved, isInvalid, isDisabled)}
      onChange={(event: ChangeEvent<HTMLInputElement>) => {
        onValueChange(event.target.value);
      }}
    />
  );
}
