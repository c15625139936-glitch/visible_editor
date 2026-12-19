/**
 * T47：顶栏的「未连接项目」入口。
 *
 * 只在**没连上项目**时出现（`connected: true` 直接返回 null）——已连接是常态，
 * 常驻一个"一切正常"的按钮只会占地方。
 *
 * 设计取舍：入口是一颗按钮 + 可展开的说明，不是一句常驻大横幅。
 * 顶栏高度固定 48px，横幅会把"新建/素材库"挤走；而人真正卡住时才会去点它。
 */
import { useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import type { ProjectState } from "./project-state.ts";

export interface ProjectStateChipProps {
  readonly state: ProjectState;
}

const CHIP_STYLE: CSSProperties = {
  padding: "2px 8px",
  border: "var(--border-width) solid var(--color-warning, #b54708)",
  borderRadius: "var(--radius-sm)",
  color: "var(--color-warning-text, #b54708)",
  backgroundColor: "var(--color-warning-bg, #fffaeb)",
  font: "inherit",
  cursor: "pointer",
};

const PANEL_STYLE: CSSProperties = {
  position: "absolute",
  top: "calc(100% + 4px)",
  left: "var(--space-4)",
  zIndex: 30,
  display: "flex",
  flexDirection: "column",
  gap: "var(--space-1)",
  width: 420,
  padding: "var(--space-3)",
  border: "var(--border-width) solid var(--color-border)",
  borderRadius: "var(--radius-sm)",
  backgroundColor: "var(--color-bg-surface)",
  boxShadow: "0 6px 20px rgba(0, 0, 0, 0.12)",
  fontSize: "var(--font-size-sm)",
  lineHeight: 1.5,
  textAlign: "left",
};

const MUTED: CSSProperties = { color: "var(--color-text-muted)" };

export function ProjectStateChip(props: ProjectStateChipProps): ReactNode {
  const [open, setOpen] = useState(false);
  if (props.state.connected) return null;
  return (
    <>
      <button
        type="button"
        data-role="project-state-open"
        data-state={props.state.kind}
        aria-expanded={open}
        style={CHIP_STYLE}
        onClick={() => {
          setOpen((value) => !value);
        }}
      >
        {props.state.label}
      </button>
      {open ? (
        <div data-role="project-state-panel" data-state={props.state.kind} style={PANEL_STYLE}>
          <strong data-role="project-state-detail">{props.state.detail}</strong>
          <span data-role="project-state-fix">{props.state.fix}</span>
          <span data-role="project-state-code" style={{ ...MUTED, fontVariantNumeric: "tabular-nums" }}>
            {props.state.code}
          </span>
        </div>
      ) : null}
    </>
  );
}
