/**
 * Select（T08 原子层）。
 *
 * 原生 `<select>`，不造下拉列表：原生控件自带键盘操作、移动端滚轮选择与
 * 可访问语义，自己写一遍只会在这些点上输。
 *
 * `options` 是本期唯一比"统一 props"多出来的入参——下拉框没有备选项就无法成立，
 * 而备选集合来自 element-spec 的 `FieldSpec.options`，由面板生成器传进来（X08）。
 * 原语不猜、也不自己生成候选。
 *
 * 候选的 `value` 是字符串（`<option value>` 只吃串），但调用方可能把两条不同候选
 * 串化成同一个值（`400` 与 `"400"` 都是 `"400"`）——这时候靠 `value` 反查必然取错。
 * 所以每条 option 带一个 `data-field-i={i}`（i 是它在 options 里的下标），
 * `onChange` 读 `selectedIndex` 命中那条 option 的 `data-field-i`，把它作为第二个入参
 * 回传：调用方拿这个下标反查自己那份原始候选即可，不用"减去占位项数量"这种固定偏移
 * （以后加了 placeholder 偏移就错，CHG-025）。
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
  /** 第二入参是选中那条 option 的 `data-field-i`（缺省时回退 `selectedIndex`），供调用方按位置反查原始候选 */
  onValueChange: (value: string, index: number) => void;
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
        const select = event.currentTarget;
        const selected = select.options[select.selectedIndex];
        const dataFieldI = selected?.dataset["fieldI"];
        const index = dataFieldI !== undefined ? Number(dataFieldI) : select.selectedIndex;
        onValueChange(select.value, index);
      }}
    >
      {options.map((option, index) => (
        <option key={index} value={option.value} data-field-i={index}>
          {option.label}
        </option>
      ))}
    </select>
  );
}
