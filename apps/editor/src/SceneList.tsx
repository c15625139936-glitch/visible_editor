/**
 * 左栏：场景列表（T30 五区之一）。
 *
 * 列出 doc 里的场景、高亮当前选中的那条、点击切换（T31）。
 * 高亮不再是局部视图状态：`selectedSceneId` 由 EditorProvider 持有，
 * 点场景 = 换画布 + 换时间轴 L2 + 清空元素选中。若这里再存一份 local state，
 * 就立刻出现"左栏亮 A、画布画 B"的分叉——同一份状态只能有一个源。
 */
import { useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { uniqueSceneId } from "@repo/editor-core";
import { useEditor } from "./app-provider.tsx";
import { planSceneDuplicate, planSceneMove, planSceneRemove, planSceneRename } from "./scene-manage.ts";

const ACTION_STYLE: CSSProperties = {
  border: "none",
  background: "transparent",
  color: "inherit",
  font: "inherit",
  fontSize: "var(--font-size-xs, 11px)",
  opacity: 0.7,
  cursor: "pointer",
  padding: "0 2px",
};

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
  const { doc, selectedSceneId, selectScene, applyDocCommands, reportCommandError } = useEditor();
  /** 正在改名的场景 id 与草稿；null 表示没有改名在进行 */
  const [renaming, setRenaming] = useState<{ readonly id: string; readonly draft: string } | null>(null);

  const commitRename = (sceneId: string, currentName: string, next: string): void => {
    setRenaming(null);
    const plan = planSceneRename({ currentName, nextName: next });
    if (plan.ok === false) {
      // 名字不合法要说原因，不能静默丢弃用户刚打的字
      reportCommandError("改场景名", plan.reason);
      return;
    }
    if (plan.ok === "noop") return;
    applyDocCommands([{ kind: "scene.rename", sceneId, name: plan.name }], "scene.rename");
  };

  const duplicate = (sceneId: string): void => {
    const plan = planSceneDuplicate({ scenes: doc.scenes, sceneId, newSceneId: uniqueSceneId(doc, "scene") });
    if (!plan.ok) {
      reportCommandError("复制场景", plan.reason);
      return;
    }
    // 复制成功后直接跳到副本：用户点「复制」的意图就是"接着在副本上改"
    if (applyDocCommands([{ kind: "scene.duplicate", sceneId, newSceneId: plan.newSceneId }], "scene.duplicate")) {
      selectScene(plan.newSceneId);
    }
  };

  const remove = (sceneId: string): void => {
    const plan = planSceneRemove({ scenes: doc.scenes, sceneId });
    if (!plan.ok) {
      reportCommandError("删除场景", plan.reason);
      return;
    }
    if (applyDocCommands([{ kind: "scene.remove", sceneId }], "scene.remove")) selectScene(plan.nextSceneId);
  };

  const move = (sceneId: string, direction: "up" | "down"): void => {
    const plan = planSceneMove({ scenes: doc.scenes, sceneId, direction });
    if (!plan.ok) {
      // 边界上按钮已禁用，走到这里说明列表刚变过——仍然要说一句，不静默
      reportCommandError(direction === "up" ? "上移场景" : "下移场景", plan.reason);
      return;
    }
    applyDocCommands([{ kind: "scene.move", sceneId, toIndex: plan.toIndex }], "scene.move");
  };

  return (
    <nav data-role="editor-scenelist" aria-label="场景列表" style={LIST_STYLE}>
      {doc.scenes.map((scene, index) => (
        <div
          key={scene.id}
          data-role="editor-scene-item"
          data-scene-id={scene.id}
          data-active={String(scene.id === selectedSceneId)}
          style={{ ...itemStyle(scene.id === selectedSceneId), display: "flex", alignItems: "center", gap: "var(--space-2)" }}
          onClick={() => {
            selectScene(scene.id);
          }}
        >
          {renaming !== null && renaming.id === scene.id ? (
            <input
              data-role="scene-rename-input"
              autoFocus
              value={renaming.draft}
              style={{ flex: 1, minWidth: 0, font: "inherit" }}
              onClick={(event) => {
                event.stopPropagation();
              }}
              onChange={(event) => {
                setRenaming({ id: scene.id, draft: event.target.value });
              }}
              onBlur={() => {
                commitRename(scene.id, scene.name, renaming.draft);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") commitRename(scene.id, scene.name, renaming.draft);
                if (event.key === "Escape") setRenaming(null);
              }}
            />
          ) : (
            <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" }}>
              {index + 1}. {scene.name}
            </span>
          )}
          <button
            type="button"
            data-role="scene-move-up"
            style={ACTION_STYLE}
            disabled={index === 0}
            title={index === 0 ? "已经是第一条场景" : "上移到前一位"}
            onClick={(event) => {
              event.stopPropagation();
              move(scene.id, "up");
            }}
          >
            ↑
          </button>
          <button
            type="button"
            data-role="scene-move-down"
            style={ACTION_STYLE}
            disabled={index === doc.scenes.length - 1}
            title={index === doc.scenes.length - 1 ? "已经是最后一条场景" : "下移到后一位"}
            onClick={(event) => {
              event.stopPropagation();
              move(scene.id, "down");
            }}
          >
            ↓
          </button>
          <button
            type="button"
            data-role="scene-rename"
            style={ACTION_STYLE}
            onClick={(event) => {
              event.stopPropagation();
              setRenaming({ id: scene.id, draft: scene.name });
            }}
          >
            改名
          </button>
          <button
            type="button"
            data-role="scene-duplicate"
            style={ACTION_STYLE}
            onClick={(event) => {
              event.stopPropagation();
              duplicate(scene.id);
            }}
          >
            复制
          </button>
          <button
            type="button"
            data-role="scene-remove"
            style={ACTION_STYLE}
            onClick={(event) => {
              event.stopPropagation();
              remove(scene.id);
            }}
          >
            删
          </button>
        </div>
      ))}
    </nav>
  );
}
