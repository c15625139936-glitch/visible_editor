/**
 * Textarea（T08 原子层）。
 *
 * 与 Input 同样的三态，多了 `rows`：那是原生属性透传，不是"组件自己算高度"。
 * 不自增高度、不做换行归一化、不 trim 尾空格——文字内容是文档数据，
 * 任何加工都会让"面板里看到的"与"文档里存的"不一致。
 */
import type { ChangeEvent, ReactNode } from "react";
import { controlClass, fieldStyle, resolveSize, type UiStateProps } from "./base";

export interface TextareaProps extends UiStateProps {
  value: string;
  onValueChange: (value: string) => void;
  placeholder?: string | undefined;
  /** 初始可见行数；缺省交给浏览器与宿主样式 */
  rows?: number | undefined;
  /** 透给原生 `maxlength`；与 `rows` 同性质，原生属性透传不是组件自己截断 */
  maxLength?: number | undefined;
}

export function Textarea(props: TextareaProps): ReactNode {
  const { value, onValueChange, disabled, invalid, size, id, name, placeholder, rows, maxLength } =
    props;
  const ariaLabel = props["aria-label"];
  const ariaDescribedBy = props["aria-describedby"];
  const resolved = resolveSize(size);
  const isInvalid = invalid ?? false;
  const isDisabled = disabled ?? false;

  const style = fieldStyle(resolved, isInvalid, isDisabled);

  return (
    <textarea
      data-role="ui-textarea"
      className={controlClass("textarea", resolved)}
      id={id}
      name={name}
      value={value}
      placeholder={placeholder}
      rows={rows}
      maxLength={maxLength}
      disabled={disabled}
      aria-label={ariaLabel}
      aria-invalid={isInvalid ? true : undefined}
      aria-describedby={ariaDescribedBy}
      style={{ ...style, resize: "vertical", minHeight: "calc(var(--space-4) * 2)" }}
      onChange={(event: ChangeEvent<HTMLTextAreaElement>) => {
        onValueChange(event.target.value);
      }}
    />
  );
}
