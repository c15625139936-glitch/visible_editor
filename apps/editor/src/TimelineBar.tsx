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
import { uniqueSceneId } from "@repo/editor-core";
import { useEditor } from "./app-provider.tsx";
import { planSceneSplit } from "./scene-split.ts";

const WRAP_STYLE: CSSProperties = { width: "100%", height: "100%", minWidth: 0 };

/** 底栏顶部那一行小工具条：目前只有「切割」，为此单独开区而不塞进顶栏（顶栏是全局排） */
const TOOLBAR_STYLE: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: "var(--space-2)",
  padding: "2px var(--space-2)",
};

const TOOL_BUTTON_STYLE: CSSProperties = {
  border: "var(--border-width) solid var(--color-border)",
  borderRadius: "4px",
  padding: "1px 8px",
  background: "transparent",
  color: "inherit",
  font: "inherit",
  fontSize: "var(--font-size-xs, 11px)",
  cursor: "pointer",
};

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

  /**
   * 按播放头切当前场景（`SCN-03`）。切点换算、边界拒绝都在 `planSceneSplit`；
   * 跨切点的元素/音频由 `scene.split` 命令自己 点名报出来（它点名更细）。
   *
   * 切完**不改选中**：左段还是原来那条场景、id 不变，用户接着在左段上干活即可；
   * 跳到右段反而是"切完发现画布跳走了"的困惑。
   */
  const onSceneSplit = useCallback((): void => {
    if (sceneId === null) {
      reportCommandError("切割场景", "先选一条场景再切割");
      return;
    }
    const plan = planSceneSplit({ doc, sceneId, newSceneId: uniqueSceneId(doc, "scene"), playheadMs });
    if (!plan.ok) {
      reportCommandError("切割场景", plan.reason);
      return;
    }
    applyDocCommands([plan.command], "scene.split");
  }, [doc, sceneId, playheadMs, applyDocCommands, reportCommandError]);

  return (
    <div data-role="editor-timelinebar" style={{ ...WRAP_STYLE, display: "flex", flexDirection: "column" }}>
      <div data-role="timeline-toolbar" style={TOOLBAR_STYLE}>
        <button
          type="button"
          data-role="scene-split"
          title="把当前场景从播放头处切成两段；跨切点的元素与音频会拦下并点名"
          style={TOOL_BUTTON_STYLE}
          onClick={onSceneSplit}
        >
          切割
        </button>
        <span style={{ fontSize: "var(--font-size-xs, 11px)", opacity: 0.6 }}>
          播放头 {String(playheadMs)}ms
        </span>
      </div>
      <div style={{ flex: 1, minHeight: 0 }}>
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
    </div>
  );
}
