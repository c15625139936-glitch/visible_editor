/**
 * 单行字段：label + 控件 + 可选单位 / 提示（T20）。
 *
 * 这里只做一件事——把 `PanelField` 与 `element` 上的那个值塞进对应原语，
 * 再把原语的回调转成 `onPatch(field.key, value)`。除此之外一概不做：
 * - 不持有值（受控：值永远从 `element` 现读，见 `value.ts`）；
 * - 不校验、不夹取（schema 是唯一校验层）；
 * - 不拼写回路径（`rect.x` 还是 `props.x` 是宿主命令层的事，本层只回传 `field.key` 原文）。
 *
 * 外观只用 `@repo/ui` 的令牌，本文件不出现色值字面量；面板宽度与折叠由宿主决定（T30）。
 */
import type { CSSProperties, ReactElement, ReactNode } from "react";
import { Color, Input, NumberInput, Select, Slider, Switch, Textarea } from "@repo/ui";
import type { Element } from "@repo/schema";
import type { PanelField } from "./panel-spec";
import {
  boolValue,
  controlId,
  hintId,
  numberBounds,
  numberValue,
  selectOptions,
  selectPatchValue,
  selectValue,
  sliderRange,
  sliderValue,
  textValue,
  type PatchValue,
} from "./value";

export interface FieldRowProps {
  /** 元素 id：拼进控件 id，宿主同屏开两个面板也不会撞 `htmlFor` */
  elementId: string;
  field: PanelField;
  element: Element;
  onPatch: (key: string, value: PatchValue) => void;
}

/** `asset` 本期是 deferred 降级（见 `CONTROL_BINDINGS`），占位符点明该填什么 */
const ASSET_PLACEHOLDER = "URL";

const ROW_STYLE: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: "var(--space-1)",
  fontFamily: "var(--font-family-ui)",
  fontSize: "var(--font-size-sm)",
  color: "var(--color-text)",
};

/** 控件与其后缀单位排一行：单位是控件的一部分，不该另起一行显得像独立字段 */
const CONTROL_STYLE: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: "var(--space-2)",
};

const LABEL_STYLE: CSSProperties = {
  color: "var(--color-text-muted)",
  fontWeight: "var(--font-weight-medium)",
};

const HINT_STYLE: CSSProperties = {
  margin: "0",
  color: "var(--color-text-muted)",
};

interface ControlArgs {
  field: PanelField;
  element: Element;
  id: string;
  describedBy: string | undefined;
  patch: (raw: PatchValue) => void;
  /** select 专用：拿原语回传的候选下标反查原始值，越界则不回写 */
  patchSelect: (index: number) => void;
}

/**
 * 单位只贴在数字控件后面，**不进 label**：
 * "宽度 (px)" 这种写法会让用户以为换单位要换字段。
 * `slider` 例外——它自带 `ui-slider-unit` 的回显，再贴一次就是两个单位。
 */
function unitNode(unit: PanelField["unit"]): ReactNode {
  if (unit === undefined) return null;
  return (
    <span data-role="ui-inspector-unit" aria-hidden="true">
      {unit}
    </span>
  );
}

/** 按 control 选原语。映射表在 `CONTROL_BINDINGS`，这里是它的 React 侧落地。 */
function controlNode(args: ControlArgs): ReactNode {
  const { field, element, id, describedBy, patch, patchSelect } = args;
  switch (field.control) {
    case "number": {
      const bounds = numberBounds(field);
      return (
        <>
          <NumberInput
            id={id}
            aria-describedby={describedBy}
            value={numberValue(field, element)}
            onValueChange={patch}
            min={bounds.min}
            max={bounds.max}
            step={bounds.step}
          />
          {unitNode(field.unit)}
        </>
      );
    }
    case "slider": {
      const range = sliderRange(field);
      return (
        <Slider
          id={id}
          aria-describedby={describedBy}
          value={sliderValue(field, element)}
          min={range.min}
          max={range.max}
          step={range.step}
          unit={field.unit}
          onValueChange={patch}
        />
      );
    }
    case "text":
      return (
        <Input
          id={id}
          aria-describedby={describedBy}
          value={textValue(field, element)}
          onValueChange={patch}
          maxLength={field.constraints?.maxLength}
        />
      );
    case "textarea":
      return (
        <Textarea
          id={id}
          aria-describedby={describedBy}
          value={textValue(field, element)}
          onValueChange={patch}
          maxLength={field.constraints?.maxLength}
        />
      );
    case "color":
      return (
        <Color
          id={id}
          aria-describedby={describedBy}
          value={textValue(field, element)}
          onValueChange={patch}
        />
      );
    case "select":
      return (
        <Select
          id={id}
          aria-describedby={describedBy}
          value={selectValue(field, element)}
          options={selectOptions(field)}
          onValueChange={(_value, index) => patchSelect(index)}
        />
      );
    case "switch":
      return (
        <Switch
          id={id}
          aria-describedby={describedBy}
          value={boolValue(field, element)}
          onValueChange={patch}
        />
      );
    case "asset":
      // 只读降级：X08 登记的口径是"渲染 URL 文本并禁用编辑入口"，
      // 选择弹层 T21、上传 T22。回调照样接上，将来解禁不必再改一遍接线。
      return (
        <Input
          id={id}
          aria-describedby={describedBy}
          value={textValue(field, element)}
          onValueChange={patch}
          placeholder={ASSET_PLACEHOLDER}
          disabled
        />
      );
    default:
      // `FieldControl` 是封闭枚举，八条 case 已覆盖；走到这里只能是绕过了类型系统
      throw new Error(`控件 "${String(field.control)}" 没有渲染分支（key: ${field.key}）`);
  }
}

export function FieldRow(props: FieldRowProps): ReactElement {
  const { field, elementId } = props;
  const id = controlId(elementId, field.key);
  const hint = field.hint;
  const patch = (raw: PatchValue): void => {
    props.onPatch(field.key, raw);
  };
  // select 不走上面的通用 patch：串值会撞车（400 / "400"），按下标取才保原类型；越界不回写
  const patchSelect = (index: number): void => {
    const original = selectPatchValue(field, index);
    if (original !== undefined) {
      props.onPatch(field.key, original);
      return;
    }
    // 挂账（CHG-025）：越界不回写是对的——不把非法下标塞进文档，语义不动；
    // 但要留一条可诊断的提示，否则用户只会看到"选了没反应"。带 key 与下标定位。
    console.warn(
      `属性面板 select 回写落空：key=${field.key} optionIndex=${String(index)} 不在候选内`,
    );
  };
  // 挂账（CHG-025）：可动画属性只加 title 说明，不加图标、不改布局——视觉方案等 T27 定
  const animatableHint =
    field.animatable === undefined ? undefined : "该属性可动画（关键帧待 T27）";
  return (
    <div
      data-role="ui-inspector-field"
      data-control={field.control}
      style={ROW_STYLE}
      {...(animatableHint === undefined ? {} : { title: animatableHint })}
    >
      {/* htmlFor 与控件 id 同串：点 label 就能聚焦，不靠 onClick 补一遍 */}
      <label htmlFor={id} style={LABEL_STYLE}>
        {field.label}
      </label>
      <div data-role="ui-inspector-control" style={CONTROL_STYLE}>
        {controlNode({
          field,
          element: props.element,
          id,
          describedBy: hint === undefined ? undefined : hintId(elementId, field.key),
          patch,
          patchSelect,
        })}
      </div>
      {hint === undefined ? null : (
        <p id={hintId(elementId, field.key)} style={HINT_STYLE}>
          {hint}
        </p>
      )}
    </div>
  );
}
