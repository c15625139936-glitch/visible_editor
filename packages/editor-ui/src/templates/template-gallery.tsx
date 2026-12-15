/**
 * 模板选择面板（T43-b）。
 *
 * 预览是**活渲染**：`resolveScene(scene0, 0)` + `<SceneRenderer>` 按卡片宽度缩放。
 * 不预生成 PNG 的三个理由（85 §7-5）：零二进制资产、模板改了图自动跟着变、
 * 卡片尺寸自适应；静态图只在「异步列表首屏 / 分享卡片」有价值（T43-c）。
 *
 * 组件只做「展示 + 回调」：不认识 store、不认识 doc-source。新建动作归宿主，
 * 由 apps/editor 侧 `store.reset(newDocFromTemplate(id))` 落地。
 */
import { useMemo } from "react";
import type { CSSProperties, ReactNode } from "react";
import { resolveScene } from "@repo/engine";
import { SceneRenderer } from "@repo/renderer";
import { TEMPLATES, type TemplateDefinition, type TemplateId } from "./templates";

/** 预览卡宽度（px）：高度按模板画布比例推，不写死 16:9 */
const PREVIEW_WIDTH = 208;

const OVERLAY_STYLE: CSSProperties = {
  position: "fixed",
  inset: 0,
  display: "grid",
  placeItems: "center",
  background: "rgba(15, 23, 42, 0.45)",
  zIndex: 30,
};

const PANEL_STYLE: CSSProperties = {
  display: "grid",
  gap: 12,
  width: "min(760px, 92vw)",
  maxHeight: "84vh",
  overflow: "auto",
  padding: 16,
  borderRadius: 10,
  background: "#ffffff",
  boxShadow: "0 8px 32px rgba(0, 0, 0, 0.24)",
  fontFamily: "var(--font-family-ui)",
};

const GRID_STYLE: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
  gap: 12,
};

const CARD_STYLE: CSSProperties = {
  display: "grid",
  gap: 6,
  justifyItems: "start",
  padding: 8,
  border: "1px solid var(--color-border)",
  borderRadius: 8,
  background: "transparent",
  textAlign: "left",
  font: "inherit",
  cursor: "pointer",
};

export interface TemplateGalleryProps {
  readonly onPick: (id: TemplateId) => void;
  readonly onClose?: (() => void) | undefined;
}

export function TemplateGallery(props: TemplateGalleryProps): ReactNode {
  const { onPick, onClose } = props;
  return (
    <div data-role="template-gallery" style={OVERLAY_STYLE}>
      <div style={PANEL_STYLE}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{ fontWeight: 600, fontSize: 15 }}>新建作品：选一套模板</span>
          {onClose === undefined ? null : (
            <button
              type="button"
              data-role="template-gallery-close"
              onClick={onClose}
              style={{ marginLeft: "auto", border: "none", background: "transparent", fontSize: 18, cursor: "pointer" }}
            >
              ×
            </button>
          )}
        </div>
        <div style={GRID_STYLE}>
          {TEMPLATES.map((template) => (
            <TemplateCard key={template.id} template={template} onPick={onPick} />
          ))}
        </div>
      </div>
    </div>
  );
}

interface TemplateCardProps {
  readonly template: TemplateDefinition;
  readonly onPick: (id: TemplateId) => void;
}

function TemplateCard(props: TemplateCardProps): ReactNode {
  const { template, onPick } = props;
  // 预览固定取首场景 t=0：模板首场景的元素 timing 都从 0 起（templates.test 巡检）
  const scene = template.doc.scenes[0];
  const snapshot = useMemo(() => (scene === undefined ? null : resolveScene(scene, 0)), [scene]);
  if (scene === undefined || snapshot === null) return null;
  const { canvas } = template.doc;
  const scale = PREVIEW_WIDTH / canvas.width;
  return (
    <button
      type="button"
      data-role="template-card"
      data-template-id={template.id}
      onClick={() => {
        onPick(template.id);
      }}
      style={CARD_STYLE}
    >
      <div
        style={{
          position: "relative",
          width: PREVIEW_WIDTH,
          height: (PREVIEW_WIDTH * canvas.height) / canvas.width,
          overflow: "hidden",
          borderRadius: 6,
          border: "1px solid var(--color-border)",
          background: "#ffffff",
        }}
      >
        <SceneRenderer scene={scene} snapshot={snapshot} canvas={canvas} scale={scale} />
      </div>
      <span data-role="template-card-name" style={{ fontWeight: 600, fontSize: 13 }}>
        {template.name}
      </span>
      <span data-role="template-card-summary" style={{ fontSize: 12, color: "var(--color-text-muted)" }}>
        {template.summary}
      </span>
    </button>
  );
}
