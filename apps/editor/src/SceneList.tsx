/**
 * 左栏：场景列表（T30 五区之一）。
 *
 * 列出 doc 里的场景、高亮当前选中的那条、点击切换（T31）。
 * 高亮不再是局部视图状态：`selectedSceneId` 由 EditorProvider 持有，
 * 点场景 = 换画布 + 换时间轴 L2 + 清空元素选中。若这里再存一份 local state，
 * 就立刻出现"左栏亮 A、画布画 B"的分叉——同一份状态只能有一个源。
 */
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
  const { doc, selectedSceneId, selectScene } = useEditor();

  return (
    <nav data-role="editor-scenelist" aria-label="场景列表" style={LIST_STYLE}>
      {doc.scenes.map((scene, index) => (
        <div
          key={scene.id}
          data-role="editor-scene-item"
          data-active={String(scene.id === selectedSceneId)}
          style={itemStyle(scene.id === selectedSceneId)}
          onClick={() => {
            selectScene(scene.id);
          }}
        >
          {index + 1}. {scene.name}
        </div>
      ))}
    </nav>
  );
}
