/**
 * 右栏：属性面板宿主（T30 五区之一）+ 关键帧值编辑（L4-c）。
 *
 * 宿主只做三件事：把选中元素交给 `<Inspector>`、把 `onPatch` 接到 `patchField`、
 * 把选中的关键帧交给一个受控数值框（改动走 `keyframe.setValue` 命令）。
 * 面板字段生成、种类分支、值读写仍在 editor-ui / element-spec。
 *
 * 关键帧区只在「选中的帧属于当前场景」时出现：选中态跨场景留着会让右栏显示
 * 一条画布之外的轨，比不显示更糟。命中不了（帧已被删/已移动）时 `readKeyframeValue`
 * 返回 null，同样整块收起。
 */
import type { CSSProperties, ReactNode } from "react";
import {
  Inspector,
  keyframeSetEasingCommand,
  keyframeSetValueCommand,
  readKeyframeEasing,
  readKeyframeValue,
} from "@repo/editor-ui";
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

const SECTION_STYLE: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: "var(--space-2)",
  paddingBottom: "var(--space-3)",
  marginBottom: "var(--space-3)",
  borderBottom: "var(--border-width) solid var(--color-border)",
};

const TITLE_STYLE: CSSProperties = {
  margin: "0",
  fontFamily: "var(--font-family-ui)",
  fontSize: "var(--font-size-sm)",
  fontWeight: "var(--font-weight-medium)",
  color: "var(--color-text-muted)",
};

const FIELD_STYLE: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: "var(--space-2)",
  fontFamily: "var(--font-family-ui)",
  fontSize: "var(--font-size-sm)",
};

const INPUT_STYLE: CSSProperties = {
  flex: "1 1 auto",
  minWidth: 0,
  padding: "var(--space-1) var(--space-2)",
  border: "var(--border-width) solid var(--color-border)",
  borderRadius: "var(--radius-sm)",
  fontFamily: "inherit",
  fontSize: "inherit",
  color: "var(--color-text)",
  backgroundColor: "var(--color-bg-input, #ffffff)",
};

type EasingName = (typeof EASING_OPTIONS)[number]["value"];

const EASING_OPTIONS = [
  { value: "linear", label: "线性 linear" },
  { value: "easeIn", label: "缓入 easeIn" },
  { value: "easeOut", label: "缓出 easeOut" },
  { value: "easeInOut", label: "缓入缓出" },
  { value: "spring", label: "回弹 spring" },
] as const;

export function InspectorPanel(): ReactNode {
  const {
    doc,
    selectedSceneId,
    selectedKeyframe,
    applyDocCommands,
    reportCommandError,
    selectedElement,
    patchField,
  } = useEditor();

  const keyframe =
    selectedKeyframe !== null && selectedKeyframe.sceneId === selectedSceneId
      ? selectedKeyframe
      : null;
  const keyframeValue = keyframe === null ? null : readKeyframeValue(doc, keyframe);
  const keyframeEasing = keyframe === null ? null : readKeyframeEasing(doc, keyframe);

  const keyframeEditor =
    keyframe === null || keyframeValue === null ? null : (
      <section data-role="keyframe-editor" style={SECTION_STYLE}>
        <h3 style={TITLE_STYLE}>
          关键帧 · {keyframe.property} · {String(keyframe.atMs)}ms
        </h3>
        <div style={FIELD_STYLE}>
          <label htmlFor="keyframe-value">值</label>
          <input
            id="keyframe-value"
            data-role="keyframe-value"
            key={`${keyframe.elementId}:${keyframe.property}:${String(keyframe.atMs)}`}
            type="number"
            step="any"
            defaultValue={String(keyframeValue)}
            style={INPUT_STYLE}
            onBlur={(event) => {
              const next = Number(event.target.value);
              if (!Number.isFinite(next)) {
                reportCommandError("改关键帧值", "请输入数字");
                return;
              }
              const mapped = keyframeSetValueCommand(doc, { ...keyframe, value: next });
              if (!mapped.ok) {
                reportCommandError("改关键帧值", mapped.reason);
                return;
              }
              if (mapped.commands.length === 0) return;
              applyDocCommands(mapped.commands, "改关键帧值");
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
            }}
          />
        </div>
        <div style={FIELD_STYLE}>
          <label htmlFor="keyframe-easing">缓动</label>
          <select
            id="keyframe-easing"
            data-role="keyframe-easing"
            key={`ease:${keyframe.elementId}:${keyframe.property}:${String(keyframe.atMs)}`}
            defaultValue={keyframeEasing ?? "linear"}
            style={INPUT_STYLE}
            onChange={(event) => {
              const next = event.target.value as EasingName;
              const mapped = keyframeSetEasingCommand(doc, { ...keyframe, easing: next });
              if (!mapped.ok) {
                reportCommandError("改缓动", mapped.reason);
                return;
              }
              if (mapped.commands.length === 0) return;
              applyDocCommands(mapped.commands, "改缓动");
            }}
          >
            {EASING_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
      </section>
    );

  if (selectedElement === null) {
    return (
      <aside data-role="editor-inspectorpanel" style={PANEL_STYLE}>
        {keyframeEditor}
        {keyframeEditor === null ? (
          <div data-role="editor-inspector-empty" style={EMPTY_STYLE}>
            未选中元素
          </div>
        ) : null}
      </aside>
    );
  }

  const elementId = selectedElement.id;
  return (
    <aside data-role="editor-inspectorpanel" style={PANEL_STYLE}>
      {keyframeEditor}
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
