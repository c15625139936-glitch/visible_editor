/**
 * 底栏：时间轴（T28-b 接线）。
 *
 * T30 的静态占位在这里整块替换：数据来自 `useEditor().doc`，组件是
 * `@repo/editor-ui` 的 `<Timeline>`（L1 场景轨 / L2 选中场景 / L3 全局轨）。
 *
 * `selectedSceneId` 取 `doc.scenes[0].id`：画布当前渲染的就是 `CANVAS_SCENE_INDEX = 0`
 * （app-provider 的内部常量），时间轴 L2 跟着画布走，才不会「轴上一套、画布一套」。
 * T31 把选中场景提到 provider 后再改接那里，届时本文件只换一个 id 来源。
 *
 * 外层保留 `data-role="editor-timelinebar"`：T30 装配冒烟断的是「这个区在不在」，
 * 换内部组件不该顺手把区的标识也换掉——区的存在与组件内部结构是两件事。
 */
import type { CSSProperties, ReactNode } from "react";
import { Timeline } from "@repo/editor-ui";
import { useEditor } from "./app-provider.tsx";

const WRAP_STYLE: CSSProperties = { width: "100%", height: "100%", minWidth: 0 };

export function TimelineBar(): ReactNode {
  const { doc } = useEditor();
  const sceneId = doc.scenes[0]?.id;
  if (sceneId === undefined) return null;
  return (
    <div data-role="editor-timelinebar" style={WRAP_STYLE}>
      <Timeline doc={doc} selectedSceneId={sceneId} />
    </div>
  );
}
