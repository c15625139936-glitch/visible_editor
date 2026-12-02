/**
 * 右栏：属性面板宿主（T30 五区之一）。
 *
 * 只做宿主该做的两件事：把选中的元素本体交给 `<Inspector>`，把 `onPatch(key, value)`
 * 接到 `patchField`。面板字段的生成、种类分支、值读写全在 editor-ui / element-spec
 * （X08 / T20）——这里**不拼 PanelSpec，也不读 element.type 做分支**。
 *
 * 未选中给空态（A2 右半）：文案固定"未选中元素"，不渲染半成品面板。
 */
import type { CSSProperties, ReactNode } from "react";
import { Inspector } from "@repo/editor-ui";
import { useEditor } from "./app-provider.tsx";

const PANEL_STYLE: CSSProperties = {
  height: "100%",
  padding: "var(--space-4)",
  overflowY: "auto",
  borderLeft: "var(--border-width) solid var(--color-border)",
  backgroundColor: "var(--color-bg-surface)",
};

const EMPTY_STYLE: CSSProperties = {
  color: "var(--color-text-muted)",
  fontFamily: "var(--font-family-ui)",
  fontSize: "var(--font-size-sm)",
};

export function InspectorPanel(): ReactNode {
  const { selectedElement, patchField } = useEditor();

  if (selectedElement === null) {
    return (
      <aside data-role="editor-inspectorpanel" style={PANEL_STYLE}>
        <div data-role="editor-inspector-empty" style={EMPTY_STYLE}>
          未选中元素
        </div>
      </aside>
    );
  }

  const elementId = selectedElement.id;
  return (
    <aside data-role="editor-inspectorpanel" style={PANEL_STYLE}>
      <Inspector
        element={selectedElement}
        type={selectedElement.type}
        onPatch={(key, value) => {
          patchField(elementId, key, value);
        }}
      />
    </aside>
  );
}
