/**
 * 属性面板（T20）。
 *
 * 把 X08 的 `PanelSpec` 真的画出来：分组按 `GROUP_ORDER`，组内按 `spec.fields`，
 * `when` 在这里求值，值从 `element` 现读，改动一律走 `onPatch`。
 *
 * 本层**只到面板为止**。明确不做：
 * - store / 撤销栈 / 搜索框 / 多元素批量编辑（都不属于 T20）；
 * - 面板宽度与折叠（T30 的编辑器五区组装）；
 * - 画布联动。05 写的验收是"改属性即时反映到画布"，那需要宿主把 `onPatch`
 *   接进文档再重渲染画布，属 T30；本层能给的等价断言是 **`element` 变则 DOM 变**，
 *   报告里不会把它写成"已实现画布联动"。
 *
 * 无状态：整个文件没有一个 hook。控件值来自 props，写回也只走 props，
 * 所以同一份 `element` 渲染两次必然得到同一份 DOM——这是"受控"的全部含义。
 * 路径解释（`transform.x` 写回哪儿）也不在这里，本层只回传 `field.key` 原文。
 */
import type { CSSProperties, ReactElement } from "react";
import type { Element } from "@repo/schema";
import { buildPanelSpec } from "./panel-spec";
import { FieldRow } from "./FieldRow";
import { resolveGroups, type PatchValue } from "./value";

export interface InspectorProps {
  /** 当前选中的元素；面板的显示值全部从这里现读 */
  element: Element;
  /**
   * 元素类型，决定用哪份 `PanelSpec`。
   * 不收在 `Element["type"]` 里，与 `buildPanelSpec` 同一条口径：
   * 未知类型是这条 API 的合法入参（存量文档可能带旧名字，group 将来会进联合），
   * 锁死联合只会逼宿主 cast，把该抛的错藏掉。
   */
  type: string;
  /** 字段回写：第一个参数是 `field.key` 原文（点分路径），第二个是原语给回的值 */
  onPatch: (key: string, value: PatchValue) => void;
}

const ROOT_STYLE: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: "var(--space-4)",
};

const GROUP_STYLE: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: "var(--space-3)",
};

const TITLE_STYLE: CSSProperties = {
  margin: "0",
  fontFamily: "var(--font-family-ui)",
  fontSize: "var(--font-size-sm)",
  fontWeight: "var(--font-weight-medium)",
  color: "var(--color-text-muted)",
};

/**
 * 按类型生成面板并渲染。
 *
 * 未注册类型**抛错**：`buildPanelSpec` 返回 `undefined` 是"我不替你决定"的信号，
 * 而面板这一层的两种降级都更糟——渲染空面板会被读成"这种元素没参数"，
 * 静默不渲染则让宿主以为接上了。宁可让宿主看见一条错。
 */
export function Inspector({ element, type, onPatch }: InspectorProps): ReactElement {
  const panel = buildPanelSpec(type);
  if (panel === undefined) {
    throw new Error(`元素类型 "${type}" 没有注册规格，属性面板无从生成`);
  }
  const groups = resolveGroups(panel, element);
  return (
    <div data-role="ui-inspector" style={ROOT_STYLE}>
      {groups.map((group) => (
        <section
          key={group.id}
          data-role="ui-inspector-group"
          data-group={group.id}
          style={GROUP_STYLE}
        >
          <h3 data-role="ui-inspector-group-label">{group.label}</h3>
          {group.fields.map((field) => (
            <FieldRow
              key={field.key}
              elementId={element.id}
              field={field}
              element={element}
              onPatch={onPatch}
            />
          ))}
        </section>
      ))}
    </div>
  );
}
