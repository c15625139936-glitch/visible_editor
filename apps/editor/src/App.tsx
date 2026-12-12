/**
 * 编辑器五区外壳（T30）。
 *
 * CSS Grid 摆五区：顶栏整行、左中右三列、底栏整行。
 * `minmax(0,1fr)` 不是风格选择——写 `1fr` 时子元素 `min-width:auto` 会让中区
 * 撑破容器，1280 宽下横向溢出（A1 最常见的翻车点），中区与右栏都靠这条兜住。
 */
import type { CSSProperties } from "react";
import type { Doc } from "@repo/schema";
import { EditorProvider } from "./app-provider.tsx";
import { INITIAL_DOC } from "./fixture.ts";
import type { DocSource } from "./doc-source.ts";
import { TopBar } from "./TopBar.tsx";
import { SceneList } from "./SceneList.tsx";
import { CanvasArea } from "./CanvasArea.tsx";
import { InspectorPanel } from "./InspectorPanel.tsx";
import { TimelineBar } from "./TimelineBar.tsx";

const SHELL_STYLE: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "220px minmax(0, 1fr) 300px",
  gridTemplateRows: "48px minmax(0, 1fr) 160px",
  width: "100%",
  height: "100vh",
  boxSizing: "border-box",
};

/** 顶栏横跨整行 */
const TOP_STYLE: CSSProperties = { gridColumn: "1 / -1", gridRow: "1", minWidth: 0 };
/** 底栏横跨整行 */
const BOTTOM_STYLE: CSSProperties = { gridColumn: "1 / -1", gridRow: "3", minWidth: 0 };
/** 中区（画布）：唯一的弹性列，minWidth:0 配合 minmax(0,1fr) 防溢出 */
const CENTER_STYLE: CSSProperties = { gridRow: "2", gridColumn: "2", minWidth: 0, minHeight: 0 };

export interface AppProps {
  readonly initialDoc?: Doc;
  readonly docSource?: DocSource;
  readonly docReason?: string;
}

export function App(props: AppProps) {
  const initialDoc = props.initialDoc ?? INITIAL_DOC;
  return (
    <EditorProvider initialDoc={initialDoc}>
      <div data-role="editor-shell" style={SHELL_STYLE}>
        <div style={TOP_STYLE}>
          <TopBar />
        </div>
        <div style={{ gridRow: "2", gridColumn: "1", minWidth: 0, minHeight: 0 }}>
          <SceneList />
        </div>
        <div style={CENTER_STYLE}>
          <CanvasArea />
        </div>
        <div style={{ gridRow: "2", gridColumn: "3", minWidth: 0, minHeight: 0 }}>
          <InspectorPanel />
        </div>
        <div style={BOTTOM_STYLE}>
          <TimelineBar />
        </div>
        <div
          data-role="doc-source"
          style={{
            position: "fixed",
            right: 8,
            bottom: 8,
            fontSize: 12,
            opacity: 0.75,
            background: "#fff",
            border: "1px solid #d8d8d8",
            borderRadius: 4,
            padding: "2px 6px",
            zIndex: 10,
          }}
        >
          {`doc-source=${props.docSource ?? "fixture"} reason=${props.docReason ?? "none"}`}
        </div>
      </div>
    </EditorProvider>
  );
}
