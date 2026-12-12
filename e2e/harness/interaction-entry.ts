/**
 * T29 交互 harness：造一份「块够宽」的文档，把 onBlockMove / onBlockSplit 的
 * 意图收集到 window.__t29 供 e2e 读取。
 *
 * 与 T28-b 的 500 场景页分开：那份文档每场景 100ms（8px 宽）放不下 trim 手柄，
 * 且同页两个 Timeline 会让 `[data-role="timeline"]` 命中两个实例。
 */
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { parseDoc, SCHEMA_VERSION, type Doc } from "@repo/schema";
import {
  Timeline,
  type BlockMoveIntent,
  type BlockSplitIntent,
} from "@repo/editor-ui";

interface T29Probe {
  readonly moves: BlockMoveIntent[];
  readonly splits: BlockSplitIntent[];
}

declare global {
  interface Window {
    __t29: T29Probe;
  }
}

const HARNESS_DOC: Doc = parseDoc({
  version: SCHEMA_VERSION,
  id: "t29-harness",
  title: "T29 交互 harness",
  canvas: { width: 1280, height: 720 },
  scenes: [
    {
      id: "s0",
      name: "交互场景",
      duration: 5000,
      elements: [
        {
          id: "el-a",
          type: "shape",
          shape: "rect",
          timing: { start: 1000, duration: 400 },
          transform: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 },
        },
        {
          id: "el-b",
          type: "shape",
          shape: "rect",
          timing: { start: 2000, duration: 1000 },
          transform: { x: 0.5, y: 0.5, width: 0.2, height: 0.2 },
        },
      ],
      audio: [{ id: "cue-a", src: "https://example.com/demo.wav", start: 0, duration: 800 }],
    },
  ],
});

window.__t29 = { moves: [], splits: [] };

const root = document.getElementById("root");
if (root !== null) {
  createRoot(root).render(
    createElement(Timeline, {
      doc: HARNESS_DOC,
      selectedSceneId: "s0",
      onBlockMove: (intent) => {
        window.__t29.moves.push(intent);
      },
      onBlockSplit: (intent) => {
        window.__t29.splits.push(intent);
      },
    }),
  );
}
