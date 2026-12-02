/**
 * 左栏：场景列表（T30 五区之一）。
 *
 * 只做两件事：列出 doc 里的场景、高亮当前选中的那条。
 * 明确不做：接 T31 的场景切换与左右栏联动——点场景**只改这里的高亮态**，
 * 不换中区画布内容。所以高亮是纯视图状态（局部 useState），不进 EditorProvider，
 * 免得把"选了哪个场景"误当成文档真相。
 */
import { useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { useEditor } from "./app-provider.tsx";

const LIST_STYLE: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: "var(--space-2)",
  height: "100%",
  padding: "var(--space-3)",
  overflowY: "auto",
  borderRight: "var(--border-width) solid var(--color-border)",
  fontFamily: "var(--font-family-ui)",
  fontSize: "var(--font-size-sm)",
};

function itemStyle(active: boolean): CSSProperties {
  return {
    padding: "var(--space-2)",
    borderRadius: "var(--radius-sm)",
    cursor: "pointer",
    color: active ? "var(--color-accent-contrast)" : "var(--color-text)",
    backgroundColor: active ? "var(--color-accent)" : "var(--color-bg-surface)",
  };
}

export function SceneList(): ReactNode {
  const { doc } = useEditor();
  const first = doc.scenes[0];
  const [activeId, setActiveId] = useState<string>(first?.id ?? "");

  return (
    <nav data-role="editor-scenelist" aria-label="场景列表" style={LIST_STYLE}>
      {doc.scenes.map((scene, index) => (
        <div
          key={scene.id}
          data-role="editor-scene-item"
          data-active={String(scene.id === activeId)}
          style={itemStyle(scene.id === activeId)}
          onClick={() => {
            setActiveId(scene.id);
          }}
        >
          {index + 1}. {scene.name}
        </div>
      ))}
    </nav>
  );
}
