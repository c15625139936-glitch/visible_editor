/**
 * 编辑器的内存 fixture（T30）。
 *
 * 走 `parseDoc` 保证结构合法并补齐默认值，而不是手写一份"看起来像 Doc"的对象。
 * 这里刻意**不写任何色值字面量**（A6 令牌纪律）：画布 / 场景 / 文字的颜色一律
 * 交给 schema 的默认值（`Canvas.background`、`Scene.background`、`TextStyle.color`），
 * shape 也不给 fill——编辑画布要看到的是"有内容"，配色不是本任务关心的东西。
 */
import { parseDoc, SCHEMA_VERSION } from "@repo/schema";
import type { Doc } from "@repo/schema";

/** 场景时长（毫秒）：两条场景首尾相接，封面与内容各 5 秒 */
const SCENE_MS = 5000;
/** 判据素材：10s，与作品等长；端口由 strictPort 固定，故绝对 URL 稳定。 */
const AUDIO_SRC = "http://localhost:5174/demo-audio.wav";

const RAW: unknown = {
  version: SCHEMA_VERSION,
  id: "doc-t30",
  title: "示例演示",
  canvas: { width: 1280, height: 720 },
  scenes: [
    {
      id: "scene-1",
      name: "封面",
      duration: SCENE_MS,
      audio: [{ id: "cue-1", src: AUDIO_SRC, start: 0, duration: 3000 }],
      elements: [
        {
          id: "t1",
          type: "text",
          // timing 覆盖整段场景，编辑画布取 localT=0 即可见
          timing: { start: 0, duration: SCENE_MS },
          transform: { x: 0.1, y: 0.18, width: 0.6, height: 0.16 },
          text: "第一幕：标题",
          style: { fontSize: 48 },
        },
        {
          id: "s1",
          type: "shape",
          shape: "rect",
          timing: { start: 0, duration: SCENE_MS },
          transform: { x: 0.28, y: 0.46, width: 0.44, height: 0.32 },
        },
      ],
    },
    {
      id: "scene-2",
      name: "内容",
      duration: SCENE_MS,
      audio: [{ id: "cue-2", src: AUDIO_SRC, start: 0, duration: 5000 }],
      elements: [
        {
          id: "t2",
          type: "text",
          timing: { start: 0, duration: SCENE_MS },
          transform: { x: 0.15, y: 0.3, width: 0.7, height: 0.14 },
          text: "第二幕：正文",
          style: { fontSize: 36 },
        },
        {
          id: "probe-visible-3000",
          type: "shape",
          shape: "rect",
          timing: { start: 0, duration: 3000 },
          transform: { x: 0.86, y: 0.06, width: 0.08, height: 0.08 },
        },
      ],
    },
  ],
};

/** 交给 EditorProvider 作初始文档；provider 之后持有唯一一份可变副本 */
export const INITIAL_DOC: Doc = parseDoc(RAW);
