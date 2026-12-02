/**
 * 顶栏（T30 五区之一）。
 *
 * 只做静态展示：作品名、当前场景名、保存状态占位。
 * 明确不做：接 T24 自动保存、显示假的"已保存 HH:MM"——保存链路还没开工，
 * 这里出现任何"看起来已保存"的信息都是骗人。
 */
import type { CSSProperties, ReactNode } from "react";
import { useEditor } from "./app-provider.tsx";

const BAR_STYLE: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: "var(--space-4)",
  height: "100%",
  padding: "0 var(--space-4)",
  borderBottom: "var(--border-width) solid var(--color-border)",
  backgroundColor: "var(--color-bg-surface)",
  fontFamily: "var(--font-family-ui)",
  fontSize: "var(--font-size-sm)",
};

const TITLE_STYLE: CSSProperties = {
  fontWeight: "var(--font-weight-medium)",
  color: "var(--color-text)",
};

const MUTED_STYLE: CSSProperties = {
  color: "var(--color-text-muted)",
};

const SPACER_STYLE: CSSProperties = { marginLeft: "auto" };

export function TopBar(): ReactNode {
  const { doc, scene } = useEditor();
  return (
    <header data-role="editor-topbar" style={BAR_STYLE}>
      <span data-role="editor-topbar-title" style={TITLE_STYLE}>
        {doc.title}
      </span>
      <span data-role="editor-topbar-scene" style={MUTED_STYLE}>
        当前场景：{scene.name}
      </span>
      <span data-role="editor-topbar-save" style={{ ...MUTED_STYLE, ...SPACER_STYLE }}>
        保存状态：未接入
      </span>
    </header>
  );
}
