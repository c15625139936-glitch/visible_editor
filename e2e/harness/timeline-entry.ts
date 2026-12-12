/**
 * T28：时间轴 harness 的打包入口。
 *
 * 为什么不在编辑器页用 `?doc=` 压 500 场景：URL 走 HTTP 请求行，Node http 的
 * maxHeaderSize 默认 16KB，500 场景的 base64url 约 150KB，请求会被直接拒掉
 * （页面白屏，连 `editor-shell` 都渲染不出来）。harness 页在浏览器内构造文档，
 * 绕开这个长度限制，测到的仍是真 `<Timeline>` 组件与真滚动。
 *
 * 文档仍过 `parseDoc`：不做类型断言绕过校验，免得 harness 与真实文档模型漂移。
 */
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { parseDoc, type Doc } from "@repo/schema";
import { Timeline } from "@repo/editor-ui";

const SCENE_COUNT = 500;
const SCENE_MS = 100;

const HARNESS_DOC: Doc = parseDoc({
  version: 1,
  id: "t28-harness",
  title: "T28 harness 500 场景",
  canvas: { width: 1280, height: 720 },
  scenes: Array.from({ length: SCENE_COUNT }, (_, index) => ({
    id: `s${String(index)}`,
    name: `场景 ${String(index)}`,
    duration: SCENE_MS,
    elements: [
      {
        id: `e${String(index)}`,
        type: "shape",
        shape: "rect",
        timing: { start: 0, duration: SCENE_MS },
        transform: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 },
      },
    ],
  })),
});

const root = document.getElementById("root");
if (root !== null) {
  createRoot(root).render(createElement(Timeline, { doc: HARNESS_DOC, selectedSceneId: "s0" }));
}
