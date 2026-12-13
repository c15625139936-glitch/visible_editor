/**
 * 底栏：时间轴（T28-b 接线 + T26-c 落库）。
 *
 * T30 的静态占位在这里整块替换：数据来自 `useEditor().doc`，组件是
 * `@repo/editor-ui` 的 `<Timeline>`（L1 场景轨 / L2 选中场景 / L3 全局轨）。
 *
 * `selectedSceneId` 取 `doc.scenes[0].id`：画布当前渲染的就是 `CANVAS_SCENE_INDEX = 0`
 * （app-provider 的内部常量），时间轴 L2 跟着画布走，才不会「轴上一套、画布一套」。
 * T31 把选中场景提到 provider 后再改接那里，届时本文件只换一个 id 来源。
 *
 * 拖拽落库（T26-c）：意图 → 命令由 `moveIntentToCommands` 换算，命令由
 * `applyDocCommands` 依次执行再**一次** commit——元素 trim-start 会产出两条命令，
 * 逐条 commit 会让一次拖动占两步历史。
 * 音频条映射返回 ok:false，这里直接不动：命令表里没有 audio.*，不硬造。
 *
 * 外层保留 `data-role="editor-timelinebar"`：T30 装配冒烟断的是「这个区在不在」，
 * 换内部组件不该顺手把区的标识也换掉——区的存在与组件内部结构是两件事。
 */
import { useCallback } from "react";
import type { CSSProperties, ReactNode } from "react";
import { Timeline, moveIntentToCommands } from "@repo/editor-ui";
import type { BlockMoveIntent } from "@repo/editor-ui";
import { useEditor } from "./app-provider.tsx";

const WRAP_STYLE: CSSProperties = { width: "100%", height: "100%", minWidth: 0 };

export function TimelineBar(): ReactNode {
  const { doc, applyDocCommands } = useEditor();
  const sceneId = doc.scenes[0]?.id;

  const onBlockMove = useCallback(
    (intent: BlockMoveIntent): void => {
      const mapped = moveIntentToCommands(doc, intent);
      if (!mapped.ok || mapped.commands.length === 0) return;
      applyDocCommands(mapped.commands, "timeline");
    },
    [doc, applyDocCommands],
  );

  if (sceneId === undefined) return null;
  return (
    <div data-role="editor-timelinebar" style={WRAP_STYLE}>
      <Timeline doc={doc} selectedSceneId={sceneId} onBlockMove={onBlockMove} />
    </div>
  );
}
