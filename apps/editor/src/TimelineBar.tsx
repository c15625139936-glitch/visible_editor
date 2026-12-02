/**
 * 底栏：时间轴占位（T30 五区之一）。
 *
 * **纯静态占位**：只画几条硬编码的 L1 场景条块，用来占住底栏这一格、
 * 让五区布局看起来完整。明确不做：接 T28 三层轨道、任何 `t` 求值、任何
 * `resolveScene` 调用——本文件不许 import engine。
 *
 * 条块数量与宽度都写死，不读 doc：读 doc 会变成"假装联动"，比空着更误导。
 * 等 T28 开工再整块替换。
 */
import type { CSSProperties, ReactNode } from "react";

const BAR_STYLE: CSSProperties = {
  display: "flex",
  alignItems: "stretch",
  gap: "var(--space-2)",
  height: "100%",
  padding: "var(--space-3)",
  borderTop: "var(--border-width) solid var(--color-border)",
  backgroundColor: "var(--color-bg-surface)",
  fontFamily: "var(--font-family-ui)",
  fontSize: "var(--font-size-sm)",
  overflowX: "auto",
};

const LABEL_STYLE: CSSProperties = {
  alignSelf: "center",
  color: "var(--color-text-muted)",
  whiteSpace: "nowrap",
};

const TRACK_STYLE: CSSProperties = {
  display: "flex",
  flex: "1 1 auto",
  alignItems: "center",
  gap: "var(--space-1)",
  minWidth: 0,
};

const CLIP_STYLE: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  height: "var(--space-5)",
  padding: "0 var(--space-2)",
  borderRadius: "var(--radius-sm)",
  color: "var(--color-text)",
  backgroundColor: "var(--color-bg-disabled)",
  whiteSpace: "nowrap",
};

/** 硬编码占位条块：宽窄只是视觉示意，不代表真实时长 */
const PLACEHOLDER_CLIPS: readonly { id: string; label: string; basis: string }[] = [
  { id: "ph-1", label: "场景 1", basis: "3 30%" },
  { id: "ph-2", label: "场景 2", basis: "2 20%" },
  { id: "ph-3", label: "（预留）", basis: "1 10%" },
];

export function TimelineBar(): ReactNode {
  return (
    <footer data-role="editor-timelinebar" style={BAR_STYLE}>
      <span data-role="editor-timeline-label" style={LABEL_STYLE}>
        时间轴（占位 · 未接入 T28）
      </span>
      <div data-role="editor-timeline-track" style={TRACK_STYLE}>
        {PLACEHOLDER_CLIPS.map((clip) => (
          <div
            key={clip.id}
            data-role="editor-timeline-clip"
            style={{ ...CLIP_STYLE, flex: clip.basis }}
          >
            {clip.label}
          </div>
        ))}
      </div>
    </footer>
  );
}
