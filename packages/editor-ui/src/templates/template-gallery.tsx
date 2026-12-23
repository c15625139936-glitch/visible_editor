/**
 * 模板选择面板（T43-b）。
 *
 * 预览优先用 **T43-c 预生成的静态图**（`apps/editor/public/templates/<id>.png`）：
 * 打开面板不必为六张卡各跑一次 `resolveScene` + `<SceneRenderer>`。
 * 两条回退路径保证"图不会骗人"：
 * ① 图缺了/加载失败 -> 当场回退到活渲染（`SceneRenderer`），卡片不会空白；
 * ② 生成器 spec 用 `?preview=live` 强制活渲染再截图，所以图永远是从真值拍出来的。
 * 85 §7-5 当初反对的是"只留静态图、删掉活渲染"；这里活渲染仍在，只是不再默认上场。
 *
 * 组件只做「展示 + 回调」：不认识 store、不认识 doc-source。新建动作归宿主，
 * 由 apps/editor 侧 `store.reset(newDocFromTemplate(id))` 落地。
 */
import { useMemo, useState } from "react";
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
  background: "var(--color-bg-raised)",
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
};

const USE_BUTTON_STYLE: CSSProperties = {
  display: "grid",
  gap: 6,
  justifyItems: "start",
  padding: 0,
  border: "none",
  background: "transparent",
  textAlign: "left",
  font: "inherit",
  cursor: "pointer",
};

const INSERT_BUTTON_STYLE: CSSProperties = {
  border: "1px solid var(--color-border)",
  borderRadius: 4,
  background: "transparent",
  padding: "2px 8px",
  font: "inherit",
  fontSize: 12,
  cursor: "pointer",
};

export interface TemplateGalleryProps {
  readonly onPick: (id: TemplateId) => void;
  /** 追加到当前作品的场景（T43-d）；缺省则不提供「插入」按钮 */
  readonly onInsert?: ((id: TemplateId) => void) | undefined;
  readonly onClose?: (() => void) | undefined;
}

export function TemplateGallery(props: TemplateGalleryProps): ReactNode {
  const { onPick, onInsert, onClose } = props;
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
            <TemplateCard key={template.id} template={template} onPick={onPick} onInsert={onInsert} />
          ))}
        </div>
      </div>
    </div>
  );
}

interface TemplateCardProps {
  readonly template: TemplateDefinition;
  readonly onPick: (id: TemplateId) => void;
  readonly onInsert?: ((id: TemplateId) => void) | undefined;
}

function TemplateCard(props: TemplateCardProps): ReactNode {
  const { template, onPick, onInsert } = props;
  // `?preview=live` 强制活渲染：T43-c 的生成器靠它拍到真值，否则会拍到上一次的图
  const liveOnly =
    typeof window !== "undefined" &&
    new URLSearchParams(window.location.search).get("preview") === "live";
  const [previewFailed, setPreviewFailed] = useState(false);
  // 预览固定取首场景 t=0：模板首场景的元素 timing 都从 0 起（templates.test 巡检）
  const scene = template.doc.scenes[0];
  const snapshot = useMemo(() => (scene === undefined ? null : resolveScene(scene, 0)), [scene]);
  if (scene === undefined || snapshot === null) return null;
  const { canvas } = template.doc;
  const scale = PREVIEW_WIDTH / canvas.width;
  const previewHeight = (PREVIEW_WIDTH * canvas.height) / canvas.width;
  return (
    <div data-role="template-card" style={CARD_STYLE}>
    <button
      type="button"
      data-role="template-use"
      data-template-id={template.id}
      onClick={() => {
        onPick(template.id);
      }}
      style={USE_BUTTON_STYLE}
    >
      <div
        data-role="template-preview"
        data-template-preview-id={template.id}
        style={{
          position: "relative",
          width: PREVIEW_WIDTH,
          height: (PREVIEW_WIDTH * canvas.height) / canvas.width,
          overflow: "hidden",
          borderRadius: 6,
          border: "1px solid var(--color-border)",
          background: "var(--color-bg-raised)",
        }}
      >
        {liveOnly || previewFailed ? (
          <SceneRenderer
            scene={scene}
            snapshot={snapshot}
            canvas={canvas}
            scale={scale}
            animate={false}
          />
        ) : (
          <img
            data-role="template-preview-image"
            src={`/templates/${template.id}.png`}
            alt=""
            width={PREVIEW_WIDTH}
            height={previewHeight}
            onError={() => {
              setPreviewFailed(true);
            }}
            style={{
              display: "block",
              width: PREVIEW_WIDTH,
              height: previewHeight,
              objectFit: "cover",
            }}
          />
        )}
      </div>
      <span data-role="template-card-name" style={{ fontWeight: 600, fontSize: 13 }}>
        {template.name}
      </span>
      <span data-role="template-card-summary" style={{ fontSize: 12, color: "var(--color-text-muted)" }}>
        {template.summary}
      </span>
    </button>
    {onInsert === undefined ? null : (
      <button
        type="button"
        data-role="template-insert"
        data-template-insert-id={template.id}
        onClick={() => {
          onInsert(template.id);
        }}
        style={INSERT_BUTTON_STYLE}
      >
        插入当前作品
      </button>
    )}
    </div>
  );
}
