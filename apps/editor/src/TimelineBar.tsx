/**
 * 底栏：时间轴（T28-b 接线 + T26-c 落库）。
 *
 * T30 的静态占位在这里整块替换：数据来自 `useEditor().doc`，组件是
 * `@repo/editor-ui` 的 `<Timeline>`（L1 场景轨 / L2 选中场景 / L3 全局轨）。
 *
 * `selectedSceneId` 直接取 provider 的 `selectedSceneId`（T31）：画布与时间轴 L2
 * 同源于一处，才不会「轴上一套、画布一套」。切场景后 L2 跟着换，L3 全局轨不变。
 *
 * 拖拽落库（T26-c）：意图 → 命令由 `moveIntentToCommands` 换算，命令由
 * `applyDocCommands` 依次执行再**一次** commit——元素 trim-start 会产出两条命令，
 * 逐条 commit 会让一次拖动占两步历史。
 * 音频条（TML-10b）：move / trim-end / trim-start 与元素同一条路——trim-start 出两条命令，
 * 同样靠"一次 commit"避免一步拖动占两步历史；右键删除走 `audioRemoveCommand`。
 * 加音频仍无入口（要先选素材，属 CAN-01）。
 *
 * 外层保留 `data-role="editor-timelinebar"`：T30 装配冒烟断的是「这个区在不在」，
 * 换内部组件不该顺手把区的标识也换掉——区的存在与组件内部结构是两件事。
 */
import { useCallback } from "react";
import type { CSSProperties, ReactNode } from "react";
import {
  Timeline,
  audioRemoveCommand,
  keyframeAddCommand,
  keyframeRemoveCommand,
  moveIntentToCommands,
} from "@repo/editor-ui";
import type {
  AudioRemoveTarget,
  BlockMoveIntent,
  KeyframeAddTarget,
  KeyframeRemoveTarget,
} from "@repo/editor-ui";
import { useEditor } from "./app-provider.tsx";

const WRAP_STYLE: CSSProperties = { width: "100%", height: "100%", minWidth: 0 };

export function TimelineBar(): ReactNode {
  const {
    doc,
    selectedSceneId,
    playheadMs,
    seekTo,
    applyDocCommands,
    reportCommandError,
    selectKeyframe,
    selectAudio,
  } = useEditor();
  const sceneId = selectedSceneId;

  const onBlockMove = useCallback(
    (intent: BlockMoveIntent): void => {
      const mapped = moveIntentToCommands(doc, intent);
      if (!mapped.ok || mapped.commands.length === 0) return;
      applyDocCommands(mapped.commands, "timeline");
    },
    [doc, applyDocCommands],
  );

  const onKeyframeAdd = useCallback(
    (target: KeyframeAddTarget): void => {
      const mapped = keyframeAddCommand(doc, target);
      if (!mapped.ok) {
        reportCommandError("加关键帧", mapped.reason);
        return;
      }
      if (mapped.commands.length === 0) return;
      applyDocCommands(mapped.commands, "加关键帧");
    },
    [doc, applyDocCommands, reportCommandError],
  );

  const onKeyframeRemove = useCallback(
    (target: KeyframeRemoveTarget): void => {
      const mapped = keyframeRemoveCommand(doc, target);
      if (!mapped.ok) {
        reportCommandError("删关键帧", mapped.reason);
        return;
      }
      if (mapped.commands.length === 0) return;
      applyDocCommands(mapped.commands, "删关键帧");
    },
    [doc, applyDocCommands, reportCommandError],
  );

  const onAudioRemove = useCallback(
    (target: AudioRemoveTarget): void => {
      const mapped = audioRemoveCommand(target);
      if (!mapped.ok) {
        reportCommandError("删音频", mapped.reason);
        return;
      }
      if (mapped.commands.length === 0) return;
      applyDocCommands(mapped.commands, "删音频");
    },
    [applyDocCommands, reportCommandError],
  );

  return (
    <div data-role="editor-timelinebar" style={WRAP_STYLE}>
      <Timeline playheadMs={playheadMs} onSeekMs={seekTo}
        doc={doc}
        selectedSceneId={sceneId}
        onBlockMove={onBlockMove}
        onKeyframeAdd={onKeyframeAdd}
        onKeyframeRemove={onKeyframeRemove}
        onKeyframeSelect={selectKeyframe}
        onAudioRemove={onAudioRemove}
        onAudioSelect={selectAudio}
      />
    </div>
  );
}
