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
import { useCallback, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import {
  DEFAULT_PX_PER_MS,
  TIMELINE_ZOOM,
  Timeline,
  audioRemoveCommand,
  keyframeAddCommand,
  keyframeRemoveCommand,
  moveIntentToCommands,
  planAlignTiming,
  planShiftTiming,
} from "@repo/editor-ui";
import type {
  AudioRemoveTarget,
  BlockMoveIntent,
  KeyframeAddTarget,
  KeyframeRemoveTarget,
} from "@repo/editor-ui";
import { uniqueElementId, uniqueSceneId } from "@repo/editor-core";
import { useEditor } from "./app-provider.tsx";
import { planSceneSplit } from "./scene-split.ts";
import { AUTO_TAIL_MS, manualTrimConfirmText } from "./scene-duration.ts";
import { groupDragDelta } from "./timeline-group-drag.ts";
import { planElementDuplicateMany, planElementRemoveMany } from "./element-manage.ts";
import { planGroupPrune } from "./grouping.ts";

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
   * 条块多选（`T-09`）。选中集合元素是**块 id**（`element:<id>`），批量命令要的是
   * 元素 id，转换只在这一层做一次；非元素块（场景/音频/关键帧）即使被框到也没有
   * 对应的批量命令，直接滤掉，而不是让"选上了却没反应"。
   */
  const [selectedBlockIds, setSelectedBlockIds] = useState<readonly string[]>([]);
  /**
   * 横向倍率（毫秒→像素）。放在这一层而不是 Timeline 内部：缩放滑杆要能读到它，
   * 而"当前倍率"属于宿主的视图状态（和播放头一样，不是文档数据、不进撤销栈）。
   */
  const [pxPerMs, setPxPerMs] = useState<number>(DEFAULT_PX_PER_MS);
  const selectedElementIds = selectedBlockIds
    .filter((id) => id.startsWith("element:"))
    .map((id) => id.slice("element:".length));

  const onBatchShift = useCallback(
    (deltaMs: number): void => {
      if (sceneId === null) return;
      const plan = planShiftTiming({ doc, sceneId, elementIds: selectedElementIds, deltaMs });
      if (!plan.ok) {
        reportCommandError("批量平移条块", plan.reason);
        return;
      }
      // 全部顶在边界时不发命令：这条路径不该往撤销栈里压空步
      if (plan.commands.length === 0) return;
      applyDocCommands(plan.commands, "timeline.shift");
    },
    [doc, sceneId, selectedElementIds, applyDocCommands, reportCommandError],
  );

  const onBlockMove = useCallback(
    (intent: BlockMoveIntent): void => {
      /*
       * 整组拖动（M6）：拖的是"选中集合里的某一块"，就按**同一个 delta** 平移整组。
       * 为什么是 delta 而不是"把每块设成各自目标"：用户拖的是相对位移，不是绝对位置。
       * 同 delta 还顺带保证块间距不变——那是"整组"唯一能验证的语义。
       * 逐块边界夹紧交给 planShiftTiming（已按场景边界逐块夹），所以拖到头上时各块依次停住。
       */
      const groupDelta = groupDragDelta(
        intent,
        selectedElementIds,
        doc.scenes.find((item) => item.id === intent.sceneId),
      );
      if (groupDelta !== null) {
        if (groupDelta !== 0) onBatchShift(groupDelta);
        return;
      }
      const mapped = moveIntentToCommands(doc, intent);
      if (!mapped.ok || mapped.commands.length === 0) return;
      if (intent.kind === "scene" && intent.mode === "trim-end") {
        const scene = doc.scenes.find((item) => item.id === intent.sceneId);
        if (scene === undefined) return;
        // 自动模式下时长是派生的：拖完立刻被 `planAutoDurations` 算回去，等于白拖。
        // 与其让用户看到"拖了没反应"，不如直接说清楚该关哪个开关。
        if ((scene.durationMode ?? "manual") === "auto") {
          reportCommandError(
            "改场景时长",
            `场景 ${scene.name} 是自动时长（内容结束 + ${String(AUTO_TAIL_MS)}ms），拖右缘会被立刻算回去；要手拉请先把「时长模式」切成手动`,
          );
          return;
        }
        // 压短且会裁到内容 → 二次确认（`T-06`）。加长不弹。
        const next = Math.round(intent.durationMs);
        if (next < scene.duration) {
          const text = manualTrimConfirmText(scene, next);
          if (text !== null && !window.confirm(text)) return;
        }
      }
      applyDocCommands(mapped.commands, "timeline");
    },
    [doc, applyDocCommands, reportCommandError, selectedElementIds, onBatchShift],
  );

  const onBatchAlign = useCallback(
    (edge: "start" | "end"): void => {
      if (sceneId === null) return;
      const plan = planAlignTiming({ doc, sceneId, elementIds: selectedElementIds, edge });
      if (!plan.ok) {
        reportCommandError(edge === "start" ? "起点对齐" : "终点对齐", plan.reason);
        return;
      }
      if (plan.commands.length === 0) return;
      applyDocCommands(plan.commands, "timeline.align");
    },
    [doc, sceneId, selectedElementIds, applyDocCommands, reportCommandError],
  );

  /**
   * 批量删除。走的是右栏同一个 `planElementRemoveMany`（锁定判据不漂移），
   * 并且**先修剪成组名册再删元素**——顺序反了中间态是"组指向已删元素"，schema 直接拒。
   */
  /**
   * 复制选中条块（M3）。与右栏「复制元素」同一个 planner，只在批量口径上不同：
   * 副本序号连续、整批一次历史，复制完选中整批副本——下一步一定是挪位置。
   */
  const onBatchDuplicate = useCallback((): void => {
    if (sceneId === null) return;
    const scene = doc.scenes.find((item) => item.id === sceneId);
    if (scene === undefined) return;
    let cursor = 0;
    const plan = planElementDuplicateMany({
      elements: scene.elements,
      elementIds: selectedElementIds,
      nextId: (source) => {
        cursor += 1;
        return uniqueElementId(scene, `${source.type}-copy-${String(cursor)}`);
      },
    });
    if (!plan.ok) {
      reportCommandError("复制选中条块", plan.reason);
      return;
    }
    const commands = plan.elements.map((element) => ({
      kind: "element.add" as const,
      sceneId,
      element,
    }));
    if (applyDocCommands(commands, "timeline.duplicate")) {
      // 块 id 带 `element:` 前缀——这里写裸元素 id 会被上面那条 filter 全滤掉，
      // 表现成"复制完反而取消选中"（用例抓到的就是这个）。
      setSelectedBlockIds(plan.elements.map((element) => `element:${element.id}`));
    }
  }, [doc, sceneId, selectedElementIds, applyDocCommands, reportCommandError]);

  const onBatchDelete = useCallback((): void => {
    if (sceneId === null) return;
    const scene = doc.scenes.find((item) => item.id === sceneId);
    if (scene === undefined) return;
    const plan = planElementRemoveMany({
      sceneId,
      elements: scene.elements,
      elementIds: selectedElementIds,
    });
    if (!plan.ok) {
      reportCommandError("删除选中条块", plan.reason);
      return;
    }
    const prune = planGroupPrune({ scene, removedElementIds: selectedElementIds });
    const commands = prune === null ? plan.commands : [prune, ...plan.commands];
    if (applyDocCommands(commands, "timeline.delete")) setSelectedBlockIds([]);
  }, [doc, sceneId, selectedElementIds, applyDocCommands, reportCommandError]);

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
        {/*
          工具条常驻三颗 + 缩放。剪映的工具条也是常驻的：无选中时删除/复制置灰而不是消失——
          "这里本来就没有这个功能"和"现在不能用"是两件事，按钮消失会让人以为后者是前者。
        */}
        <button
          type="button"
          data-role="scene-split"
          title="把当前场景从播放头处切成两段；跨切点的元素与音频会拦下并点名"
          style={TOOL_BUTTON_STYLE}
          onClick={onSceneSplit}
        >
          分割
        </button>
        <button
          type="button"
          data-role="timeline-delete-selected"
          title="删除选中的元素（与右栏删除同一条路，含成组名册修剪）"
          style={{ ...TOOL_BUTTON_STYLE, opacity: selectedElementIds.length === 0 ? 0.4 : 1 }}
          disabled={selectedElementIds.length === 0}
          onClick={onBatchDelete}
        >
          删除{selectedElementIds.length === 0 ? "" : ` ${String(selectedElementIds.length)}`}
        </button>
        <button
          type="button"
          data-role="timeline-duplicate-selected"
          title="复制选中的元素，整批一次历史，复制后选中副本"
          style={{ ...TOOL_BUTTON_STYLE, opacity: selectedElementIds.length === 0 ? 0.4 : 1 }}
          disabled={selectedElementIds.length === 0}
          onClick={onBatchDuplicate}
        >
          复制
        </button>
        <label
          data-role="timeline-zoom-label"
          title="时间轴缩放：1 秒显示多少像素"
          style={{ display: "flex", alignItems: "center", gap: "var(--space-2)", fontSize: "var(--font-size-xs, 11px)", opacity: 0.75 }}
        >
          缩放
          <input
            type="range"
            data-role="timeline-zoom"
            min={TIMELINE_ZOOM.minPxPerMs}
            max={TIMELINE_ZOOM.maxPxPerMs}
            step={0.01}
            value={pxPerMs}
            onChange={(event) => {
              setPxPerMs(Number(event.target.value));
            }}
            style={{ width: 120 }}
          />
          <span data-role="timeline-zoom-value">{`1 秒 = ${String(Math.round(pxPerMs * 1000))}px`}</span>
        </label>
        <span style={{ fontSize: "var(--font-size-xs, 11px)", opacity: 0.6 }}>
          播放头 {String(playheadMs)}ms
        </span>
        {selectedElementIds.length === 0 ? (
          <span data-role="timeline-selection-hint" style={{ fontSize: "var(--font-size-xs, 11px)", opacity: 0.6 }}>
            在 L2 空白处拖一个框可批量选条块
          </span>
        ) : (
          <span data-role="timeline-selection-bar" style={{ display: "flex", alignItems: "center", gap: "var(--space-2)" }}>
            <span style={{ fontSize: "var(--font-size-xs, 11px)", opacity: 0.7 }}>
              选中 {String(selectedElementIds.length)} 段
            </span>
            <button type="button" data-role="timeline-shift-back" title="选中条块整体左移 100ms（逐块夹在场景内）" style={TOOL_BUTTON_STYLE} onClick={() => { onBatchShift(-100); }}>
              前移 100
            </button>
            <button type="button" data-role="timeline-shift-forward" title="选中条块整体右移 100ms（逐块夹在场景内）" style={TOOL_BUTTON_STYLE} onClick={() => { onBatchShift(100); }}>
              后移 100
            </button>
            <button type="button" data-role="timeline-align-start" title="全部起点对齐到最早那个" style={TOOL_BUTTON_STYLE} onClick={() => { onBatchAlign("start"); }}>
              起点对齐
            </button>
            <button type="button" data-role="timeline-align-end" title="全部终点对齐到最晚那个" style={TOOL_BUTTON_STYLE} onClick={() => { onBatchAlign("end"); }}>
              终点对齐
            </button>
            <button type="button" data-role="timeline-clear-selection" title="只清掉框选，不删任何东西" style={TOOL_BUTTON_STYLE} onClick={() => { setSelectedBlockIds([]); }}>
              取消框选
            </button>
          </span>
        )}
      </div>
      <div style={{ flex: 1, minHeight: 0 }}>
      <Timeline playheadMs={playheadMs} onSeekMs={seekTo} pxPerMs={pxPerMs}
        doc={doc}
        selectedSceneId={sceneId}
        onBlockMove={onBlockMove}
        onKeyframeAdd={onKeyframeAdd}
        onKeyframeRemove={onKeyframeRemove}
        onKeyframeSelect={selectKeyframe}
        onAudioRemove={onAudioRemove}
        onAudioSelect={selectAudio}
        selectedBlockIds={selectedBlockIds}
        onBlockSelectionChange={setSelectedBlockIds}
      />
      </div>
    </div>
  );
}
