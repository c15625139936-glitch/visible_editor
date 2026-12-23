/**
 * 右栏：属性面板宿主（T30 五区之一）+ 关键帧值编辑（L4-c）。
 *
 * 宿主只做三件事：把选中元素交给 `<Inspector>`、把 `onPatch` 接到 `patchField`、
 * 把选中的关键帧交给一个受控数值框（改动走 `keyframe.setValue` 命令）。
 * 面板字段生成、种类分支、值读写仍在 editor-ui / element-spec。
 *
 * 关键帧区只在「选中的帧属于当前场景」时出现：选中态跨场景留着会让右栏显示
 * 一条画布之外的轨，比不显示更糟。命中不了（帧已被删/已移动）时 `readKeyframeValue`
 * 返回 null，同样整块收起。
 *
 * 音频区（TML-10b2）同理：只在选中音频条仍属当前场景时出现；四项音量 / 循环 /
 * 淡入 / 淡出都走 `audio.patch`，一次改动一条命令。
 */
import type { CSSProperties, ReactNode } from "react";
import { useState } from "react";
import {
  Inspector,
  audioPatchCommand,
  keyframeSetEasingCommand,
  keyframeSetValueCommand,
  readKeyframeEasing,
  readKeyframeValue,
} from "@repo/editor-ui";
import { uniqueElementId } from "@repo/editor-core";
import { TRANSITION_MAX_MS, TRANSITION_MIN_MS } from "@repo/schema";
import type { Scene, TransitionKind } from "@repo/schema";
import { getElementSpec } from "@repo/element-spec";
import { useEditor } from "./app-provider.tsx";
import { AUTO_TAIL_MS, contentEndMs } from "./scene-duration.ts";

const PANEL_STYLE: CSSProperties = {
  height: "100%",
  padding: "var(--space-4)",
  overflowY: "auto",
  borderLeft: "var(--border-width) solid var(--color-border)",
  backgroundColor: "var(--color-bg-surface)",
};

import {
  SHAPE_LABELS,
  planShapeElementAdd,
  planElementDuplicate,
  planElementDuplicateMany,
  planElementLock,
  planElementRemove,
  planElementRemoveMany,
  planTextElementAdd,
} from "./element-manage.ts";
import {
  nextGroupId,
  planGroupCreate,
  planGroupDissolve,
  planGroupPrune,
  planGroupRetime,
} from "./grouping.ts";
import { ArrangeBar } from "./ArrangeBar.tsx";
import { TextRichSection } from "./TextRichSection.tsx";
import {
  EMPHASIS_PRESETS,
  ENTRANCE_PRESETS,
  EXIT_PRESETS,
  planClearEntranceCommands,
  planEntranceCommands,
  planExitCommands,
} from "./entrance-animation.ts";

const EMPTY_STYLE: CSSProperties = {
  color: "var(--color-text-muted)",
  fontFamily: "var(--font-family-ui)",
  fontSize: "var(--font-size-sm)",
};

const SECTION_STYLE: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: "var(--space-2)",
  paddingBottom: "var(--space-3)",
  marginBottom: "var(--space-3)",
  borderBottom: "var(--border-width) solid var(--color-border)",
};

/** 右栏的四个 tab。顺序即剪映的习惯顺序：先在画面里定位，再配动画，再改文字，最后调音频 */
export type InspectorTabId = "visual" | "animation" | "text" | "audio";

const TAB_LABELS: Record<InspectorTabId, string> = {
  visual: "画面",
  animation: "动画",
  text: "文字",
  audio: "音频",
};

const TABBAR_STYLE: CSSProperties = {
  display: "flex",
  gap: "var(--space-2)",
  paddingBottom: "var(--space-2)",
  marginBottom: "var(--space-3)",
  borderBottom: "var(--border-width) solid var(--color-border)",
};

/**
 * tab 面板的显隐。
 *
 * 用 `display: none` 而不是"不渲染"：右栏的分组是**同一份文档的四个视角**，
 * 不是四条独立流程。全量挂载让三件事变简单：① 切 tab 不丢输入焦点里的值；
 * ② 既有 jsdom 用例仍能 querySelector 到被藏起来的按钮（jsdom 不做可见性判断，
 * dispatchEvent 照常触发），所以这一刀不需要改任何一条既有断言；
 * ③ 新增 tab 只需在 available 里加一项，不用重排 JSX。
 * 真浏览器里隐藏的元素本来也点不到，所以对真机行为没有副作用。
 */
function tabPanelStyle(active: InspectorTabId, id: InspectorTabId): CSSProperties {
  // contents 让被包裹的 section 仍按右栏的块流排（否则每块都会多出一层无样式的 div）
  return { display: active === id ? "contents" : "none" };
}

/** tab 条：只画有内容的 tab——点开一个空面板和没有这个 tab 一样糟 */
function InspectorTabBar(props: {
  readonly active: InspectorTabId;
  readonly available: readonly InspectorTabId[];
  readonly onChange: (id: InspectorTabId) => void;
}): ReactNode {
  return (
    <div data-role="inspector-tabs" style={TABBAR_STYLE}>
      {props.available.map((id) => {
        const selected = id === props.active;
        return (
          <button
            key={id}
            type="button"
            data-role="inspector-tab"
            data-tab={id}
            data-active={selected ? "true" : "false"}
            onClick={() => {
              props.onChange(id);
            }}
            style={{
              font: "inherit",
              cursor: "pointer",
              padding: "2px 10px",
              borderRadius: "4px",
              border: "var(--border-width) solid var(--color-border)",
              background: selected ? "var(--color-accent)" : "transparent",
              color: selected ? "var(--color-bg-surface)" : "inherit",
            }}
          >
            {TAB_LABELS[id]}
          </button>
        );
      })}
    </div>
  );
}

/**
 * 已隐藏元素列表（T49）。
 *
 * 为什么必须有这一块：隐藏的元素既不在画布上、也不参与命中测试（engine 已把它
 * 折进 visible=false），一旦用户点了别的元素，那个隐藏元素就**再也点不到**了。
 * 没有这条入口，"隐藏"就等于"永久删除"，用户只能靠 Cmd+Z 找回来。
 * 选中态也保不住——选中的是另一块。
 */
function HiddenElements(props: {
  readonly elements: readonly { readonly id: string; readonly name?: string | undefined; readonly type: string }[];
  readonly onShow: (id: string) => void;
}): ReactNode {
  if (props.elements.length === 0) return null;
  return (
    <section data-role="hidden-elements" style={SECTION_STYLE}>
      <h3 style={TITLE_STYLE}>已隐藏 {String(props.elements.length)}</h3>
      {props.elements.map((element) => (
        <div key={element.id} style={FIELD_STYLE}>
          <span style={{ ...EMPTY_STYLE, flex: "1 1 auto", overflow: "hidden", textOverflow: "ellipsis" }}>
            {element.name ?? element.type}
          </span>
          <button
            type="button"
            data-role="hidden-element-show"
            data-element-id={element.id}
            style={{ border: "var(--border-width) solid var(--color-border)", borderRadius: "4px", padding: "1px 6px", background: "var(--color-bg-control)", font: "inherit", cursor: "pointer" }}
            onClick={() => {
              props.onShow(element.id);
            }}
          >
            显示
          </button>
        </div>
      ))}
    </section>
  );
}

/** 新转场的默认时长：600ms 落在 0.2–2s 中段的偏短一侧，观感不拖沓 */
const TRANSITION_DEFAULT_MS = 600;

/** 8 个选项的文案。`push-*` 的方向指的是**上一幕被推向哪边** */
const TRANSITION_OPTIONS: readonly { value: TransitionKind; label: string }[] = [
  { value: "none", label: "无" },
  { value: "fade", label: "淡入淡出" },
  { value: "push-left", label: "推移 · 向左" },
  { value: "push-right", label: "推移 · 向右" },
  { value: "push-up", label: "推移 · 向上" },
  { value: "push-down", label: "推移 · 向下" },
  { value: "zoom", label: "缩放" },
  { value: "wipe", label: "擦除" },
];

const HINT_STYLE: CSSProperties = { fontSize: "0.85em", opacity: 0.7 };

const TITLE_STYLE: CSSProperties = {
  margin: "0",
  fontFamily: "var(--font-family-ui)",
  fontSize: "var(--font-size-sm)",
  fontWeight: "var(--font-weight-medium)",
  color: "var(--color-text-muted)",
};

const FIELD_STYLE: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: "var(--space-2)",
  fontFamily: "var(--font-family-ui)",
  fontSize: "var(--font-size-sm)",
};

const INPUT_STYLE: CSSProperties = {
  flex: "1 1 auto",
  minWidth: 0,
  padding: "var(--space-1) var(--space-2)",
  border: "var(--border-width) solid var(--color-border)",
  borderRadius: "var(--radius-sm)",
  fontFamily: "inherit",
  fontSize: "inherit",
  color: "var(--color-text)",
  backgroundColor: "var(--color-bg-input, #ffffff)",
};

type EasingName = (typeof EASING_OPTIONS)[number]["value"];

const EASING_OPTIONS = [
  { value: "linear", label: "线性 linear" },
  { value: "easeIn", label: "缓入 easeIn" },
  { value: "easeOut", label: "缓出 easeOut" },
  { value: "easeInOut", label: "缓入缓出" },
  { value: "spring", label: "回弹 spring" },
] as const;

export function InspectorPanel(): ReactNode {
  const {
    doc,
    selectedSceneId,
    selectedKeyframe,
    selectedAudioId,
    selectAudio,
    applyDocCommands,
    reportCommandError,
    selectedElement,
    selectedElements,
    selectedElementIds,
    patchField,
    scene,
    selectedElementId,
    select,
    selectMany,
    cropElementId,
    startCrop,
    endCrop,
  } = useEditor();
  /**
   * 当前 tab。默认「画面」：选中元素后第一件事九成是挪位置/改尺寸，
   * 入场出场动画是第二步。切 tab 不改选中，也不重置任何输入。
   */
  const [activeTab, setActiveTab] = useState<InspectorTabId>("visual");

  const keyframe =
    selectedKeyframe !== null && selectedKeyframe.sceneId === selectedSceneId
      ? selectedKeyframe
      : null;
  const keyframeValue = keyframe === null ? null : readKeyframeValue(doc, keyframe);
  const keyframeEasing = keyframe === null ? null : readKeyframeEasing(doc, keyframe);


  const audioTarget =
    selectedAudioId === null ? null : { sceneId: selectedSceneId, audioId: selectedAudioId };
  const cue =
    audioTarget === null
      ? undefined
      : doc.scenes.find((item) => item.id === audioTarget.sceneId)?.audio.find(
          (item) => item.id === audioTarget.audioId,
        );

  /**
   * 当前场景里被作者隐藏的元素（T49）。用它渲染「显示」入口——
   * 隐藏元素在画布上既不可见也不可点，这里是唯一的回程。
   */
  const hiddenElements = scene.elements.filter((element) => element.hidden === true);
  const showElement = (id: string): void => {
    applyDocCommands([{ kind: "element.flags", sceneId: scene.id, elementId: id, hidden: false }], "element.flags");
  };
  const hiddenSection = <HiddenElements elements={hiddenElements} onShow={showElement} />;

  const patchCue = (path: string, value: unknown): void => {
    if (audioTarget === null) return;
    const mapped = audioPatchCommand(doc, audioTarget, path, value);
    if (!mapped.ok) {
      reportCommandError("改音频属性", mapped.reason);
      return;
    }
    if (mapped.commands.length === 0) return;
    applyDocCommands(mapped.commands, "改音频属性");
  };

  const audioEditor =
    audioTarget === null || cue === undefined ? null : (
      <section data-role="audio-editor" style={SECTION_STYLE}>
        <h3 style={TITLE_STYLE}>
          音频 · {cue.id} · {String(cue.start)}–{String(cue.start + cue.duration)}ms
        </h3>
        <div style={FIELD_STYLE}>
          <label htmlFor="audio-volume">音量</label>
          <input
            id="audio-volume"
            data-role="audio-volume"
            key={`vol:${cue.id}:${String(cue.volume)}`}
            type="number"
            min="0"
            max="1"
            step="0.05"
            defaultValue={String(cue.volume)}
            style={INPUT_STYLE}
            onBlur={(event) => {
              patchCue("volume", Number(event.target.value));
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
            }}
          />
        </div>
        <div style={FIELD_STYLE}>
          <label htmlFor="audio-loop">循环</label>
          <input
            id="audio-loop"
            data-role="audio-loop"
            type="checkbox"
            checked={cue.loop}
            onChange={(event) => {
              patchCue("loop", event.target.checked);
            }}
          />
        </div>
        <div style={FIELD_STYLE}>
          <label htmlFor="audio-fade-in">淡入 ms</label>
          <input
            id="audio-fade-in"
            data-role="audio-fade-in"
            key={`fi:${cue.id}:${String(cue.fadeIn)}`}
            type="number"
            min="0"
            step="10"
            defaultValue={String(cue.fadeIn)}
            style={INPUT_STYLE}
            onBlur={(event) => {
              patchCue("fadeIn", Number(event.target.value));
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
            }}
          />
        </div>
        <div style={FIELD_STYLE}>
          <label htmlFor="audio-fade-out">淡出 ms</label>
          <input
            id="audio-fade-out"
            data-role="audio-fade-out"
            key={`fo:${cue.id}:${String(cue.fadeOut)}`}
            type="number"
            min="0"
            step="10"
            defaultValue={String(cue.fadeOut)}
            style={INPUT_STYLE}
            onBlur={(event) => {
              patchCue("fadeOut", Number(event.target.value));
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
            }}
          />
        </div>
        <button
          type="button"
          data-role="audio-deselect"
          style={INPUT_STYLE}
          onClick={() => {
            selectAudio(null);
          }}
        >
          取消选中音频
        </button>
      </section>
    );

  const keyframeEditor =
    keyframe === null || keyframeValue === null ? null : (
      <section data-role="keyframe-editor" style={SECTION_STYLE}>
        <h3 style={TITLE_STYLE}>
          关键帧 · {keyframe.property} · {String(keyframe.atMs)}ms
        </h3>
        <div style={FIELD_STYLE}>
          <label htmlFor="keyframe-value">值</label>
          <input
            id="keyframe-value"
            data-role="keyframe-value"
            key={`${keyframe.elementId}:${keyframe.property}:${String(keyframe.atMs)}`}
            type="number"
            step="any"
            defaultValue={String(keyframeValue)}
            style={INPUT_STYLE}
            onBlur={(event) => {
              const next = Number(event.target.value);
              if (!Number.isFinite(next)) {
                reportCommandError("改关键帧值", "请输入数字");
                return;
              }
              const mapped = keyframeSetValueCommand(doc, { ...keyframe, value: next });
              if (!mapped.ok) {
                reportCommandError("改关键帧值", mapped.reason);
                return;
              }
              if (mapped.commands.length === 0) return;
              applyDocCommands(mapped.commands, "改关键帧值");
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
            }}
          />
        </div>
        <div style={FIELD_STYLE}>
          <label htmlFor="keyframe-easing">缓动</label>
          <select
            id="keyframe-easing"
            data-role="keyframe-easing"
            key={`ease:${keyframe.elementId}:${keyframe.property}:${String(keyframe.atMs)}`}
            defaultValue={keyframeEasing ?? "linear"}
            style={INPUT_STYLE}
            onChange={(event) => {
              const next = event.target.value as EasingName;
              const mapped = keyframeSetEasingCommand(doc, { ...keyframe, easing: next });
              if (!mapped.ok) {
                reportCommandError("改缓动", mapped.reason);
                return;
              }
              if (mapped.commands.length === 0) return;
              applyDocCommands(mapped.commands, "改缓动");
            }}
          >
            {EASING_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
      </section>
    );

  /**
   * 场景设置（A-05）：只在"未选中元素"时出现——与 PPT 里"点页面空白处 = 页面设置"
   * 同一心智，也不给元素属性面板添噪声。第一幕的转场控件照样可见但会写明无效：
   * 第一幕没有上一幕，`transitionAt` 会忽略它。运行时忽略而不是禁止写入，是因为
   * 把某一幕拖到最前是常见操作，删掉/重写别人的配置比"存着但不生效"更意外。
   */
  const sceneIsFirst = doc.scenes.findIndex((item) => item.id === scene.id) <= 0;
  const transition = scene.transition;
  const transitionKind: TransitionKind = transition?.kind ?? "none";
  const transitionMs = transition?.durationMs ?? TRANSITION_DEFAULT_MS;
  const setTransition = (kind: TransitionKind, durationMs: number): void => {
    const next: Scene["transition"] | null = kind === "none" ? null : { kind, durationMs };
    applyDocCommands([{ kind: "scene.transition", sceneId: scene.id, transition: next }], "scene.transition");
  };
  const sceneSettings = (
    <section data-role="scene-settings" style={SECTION_STYLE}>
      <h3 style={TITLE_STYLE}>场景设置 · {scene.name}</h3>
      <div style={FIELD_STYLE}>
        <label htmlFor="scene-duration-mode">时长模式</label>
        <select
          id="scene-duration-mode"
          data-role="scene-duration-mode"
          value={scene.durationMode ?? "manual"}
          style={INPUT_STYLE}
          onChange={(event) => {
            const mode = event.target.value === "auto" ? "auto" : "manual";
            applyDocCommands([{ kind: "scene.durationMode", sceneId: scene.id, mode }], "scene.durationMode");
          }}
        >
          <option value="manual">手动</option>
          <option value="auto">自动</option>
        </select>
        <span data-role="scene-duration-hint" style={HINT_STYLE}>
          {(scene.durationMode ?? "manual") === "auto"
            ? `自动 = 内容最晚退场 ${String(contentEndMs(scene))}ms + 尾白 ${String(AUTO_TAIL_MS)}ms，当前 ${String(scene.duration)}ms`
            : `当前 ${String(scene.duration)}ms；拖时间轴场景块右缘可拉长压短`}
        </span>
      </div>
      <div style={FIELD_STYLE}>
        <label htmlFor="scene-transition-kind">转场</label>
        <select
          id="scene-transition-kind"
          data-role="scene-transition-kind"
          value={transitionKind}
          style={INPUT_STYLE}
          onChange={(event) => {
            const kind = event.target.value as TransitionKind;
            setTransition(kind, transitionMs);
          }}
        >
          {TRANSITION_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>{option.label}</option>
          ))}
        </select>
      </div>
      {transitionKind === "none" ? null : (
        <div style={FIELD_STYLE}>
          <label htmlFor="scene-transition-duration">转场时长 ms</label>
          <input
            id="scene-transition-duration"
            data-role="scene-transition-duration"
            key={`${scene.id}:${String(transitionMs)}`}
            type="number"
            min={TRANSITION_MIN_MS}
            max={Math.min(TRANSITION_MAX_MS, scene.duration)}
            step={50}
            defaultValue={String(transitionMs)}
            style={INPUT_STYLE}
            onBlur={(event) => {
              const raw = Math.round(Number(event.target.value));
              const clamped = Math.min(
                TRANSITION_MAX_MS,
                Math.max(TRANSITION_MIN_MS, Number.isFinite(raw) ? raw : TRANSITION_DEFAULT_MS),
              );
              // 超过场景时长不在这里夹：那会让作者以为设成了 2s。交给 schema 报错。
              setTransition(transitionKind, clamped);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
            }}
          />
          <span data-role="scene-transition-hint" style={HINT_STYLE}>
            {scene.duration < TRANSITION_MIN_MS
              ? "当前场景太短，放不下转场"
              : `0.2–2s，且不超过场景时长 ${String(scene.duration)}ms`}
          </span>
          {sceneIsFirst ? (
            <span data-role="scene-transition-first-hint" style={HINT_STYLE}>
              第一幕没有上一幕，转场不生效
            </span>
          ) : null}
        </div>
      )}
    </section>
  );

  if (selectedElement === null) {
    return (
      <aside data-role="editor-inspectorpanel" style={PANEL_STYLE}>
        <InspectorTabBar
          active={activeTab}
          available={(["visual"] as InspectorTabId[]).concat(
            keyframeEditor === null ? [] : ["animation"],
            audioEditor === null ? [] : ["audio"],
          )}
          onChange={setActiveTab}
        />
        <div
          data-role="inspector-tab-panel"
          data-tab="visual"
          style={tabPanelStyle(activeTab, "visual")}
        >
        {hiddenSection}
        {sceneSettings}
        <section style={SECTION_STYLE}>
          <ArrangeBar />
        </section>
        {keyframeEditor === null && audioEditor === null ? (
          <div data-role="editor-inspector-empty" style={EMPTY_STYLE}>
            <p style={{ margin: 0 }}>未选中元素</p>
            <button
              type="button"
              data-role="element-add-text"
              style={{ marginTop: "var(--space-2)", border: "var(--border-width) solid var(--color-border)", borderRadius: "4px", padding: "2px 8px", background: "var(--color-bg-control)", font: "inherit", cursor: "pointer" }}
              onClick={() => {
                const plan = planTextElementAdd({
                  sceneId: scene.id,
                  elementId: uniqueElementId(scene, "text"),
                  sceneDurationMs: scene.duration,
                  elements: scene.elements,
                });
                if (!plan.ok) {
                  reportCommandError("新建文本", plan.reason);
                  return;
                }
                // 新建后立刻选中它：用户下一步一定是改文字/改位置，不该再点一次
                if (applyDocCommands([{ kind: "element.add", sceneId: scene.id, element: plan.element }], "element.add")) {
                  select(plan.element.id);
                }
              }}
            >
              新建文本
            </button>
            {/*
              形状（E-06）：三个按钮而不是一个"形状"下拉 —— 选项只有三个，
              少一次点击就少一次"我到底加了个什么"的犹豫。
              data-role 带上种类，e2e 可以直接点"矩形"。
            */}
            <div style={{ display: "flex", gap: "var(--space-2)", marginTop: "var(--space-2)" }}>
              {(["rect", "ellipse", "line"] as const).map((kind) => (
                <button
                  key={kind}
                  type="button"
                  data-role={`element-add-shape-${kind}`}
                  style={{ border: "var(--border-width) solid var(--color-border)", borderRadius: "4px", padding: "2px 8px", background: "var(--color-bg-control)", font: "inherit", cursor: "pointer" }}
                  onClick={() => {
                    const plan = planShapeElementAdd({
                      sceneId: scene.id,
                      elementId: uniqueElementId(scene, kind),
                      kind,
                      sceneDurationMs: scene.duration,
                      elements: scene.elements,
                    });
                    if (!plan.ok) {
                      reportCommandError(`新建${SHAPE_LABELS[kind]}`, plan.reason);
                      return;
                    }
                    // 与新建文本同一条路：加完立刻选中，用户下一步就是调填充/位置
                    if (
                      applyDocCommands(
                        [{ kind: "element.add", sceneId: scene.id, element: plan.element }],
                        "element.add",
                      )
                    ) {
                      select(plan.element.id);
                    }
                  }}
                >
                  {SHAPE_LABELS[kind]}
                </button>
              ))}
            </div>
          </div>
        ) : null}
        </div>
        <div
          data-role="inspector-tab-panel"
          data-tab="animation"
          style={tabPanelStyle(activeTab, "animation")}
        >
          {keyframeEditor}
        </div>
        <div data-role="inspector-tab-panel" data-tab="audio" style={tabPanelStyle(activeTab, "audio")}>
          {audioEditor}
        </div>
      </aside>
    );
  }

  /**
   * 多选（`ELM-04`）：属性面板只对单元素有意义，这里换成一条批量动作行。
   * 此前多选后按「删除元素」只删掉最后一个——框选三块掉一块，最容易被当成按钮坏了。
   * 批量删除/复制都拼成**一次 applyDocCommands**（N 条命令 = 一步历史），
   * 否则 Ctrl+Z 一次只回来一块。
   */
  if (selectedElementIds.length > 1) {
    /**
     * 组区块（E-08）。三种状态，各自对应一个真实需求：
     * - 选中的正好就是某个组 → 显示组窗口（起点/时长）+ 解散；
     * - 选中的元素互相独立 → 显示"成组"；
     * - 选中里掺了别的组成员 → 显示"成组"但禁用，并说清是哪个元素挡住了。
     *
     * 不做"选中整组 + 多选别的也能改组"：那种情况下改组的语义是"把新元素加进组"，
     * 加成员要走"解散后重成组"，否则名册里的旧时序快照会被覆盖，解散就回不去了。
     */
    const groupOfSelection = (scene.groups ?? []).find((group) =>
      group.members.some((member) => selectedElementIds.includes(member.elementId)),
    );
    const wholeGroup =
      groupOfSelection !== undefined &&
      groupOfSelection.members.length === selectedElementIds.length &&
      groupOfSelection.members.every((member) => selectedElementIds.includes(member.elementId));
    const blockedByOtherGroup =
      groupOfSelection !== undefined &&
      !wholeGroup &&
      groupOfSelection.members.some((member) => selectedElementIds.includes(member.elementId));

    const groupSection = (
      <section
        data-role="element-group-section"
        style={{ borderBottom: "var(--border-width) solid var(--color-border)", paddingBottom: "var(--space-2)" }}
      >
        {wholeGroup && groupOfSelection !== undefined ? (
          <>
            <h3 data-role="element-group-title" style={{ fontSize: "var(--font-size-sm)", margin: "0 0 var(--space-2)" }}>
              组 · {String(groupOfSelection.members.length)} 个元素共用进出场
            </h3>
            <div style={FIELD_STYLE}>
              <label htmlFor="group-start">组起点 ms</label>
              <input
                id="group-start"
                data-role="group-start"
                key={`gs:${groupOfSelection.id}:${String(groupOfSelection.timing.start)}`}
                type="number"
                min="0"
                step="10"
                defaultValue={String(groupOfSelection.timing.start)}
                style={INPUT_STYLE}
                onBlur={(event) => {
                  const plan = planGroupRetime({
                    scene,
                    groupId: groupOfSelection.id,
                    timing: { start: Number(event.target.value), duration: groupOfSelection.timing.duration },
                  });
                  if (!plan.ok) {
                    reportCommandError("改组进出场", plan.reason);
                    return;
                  }
                  applyDocCommands(plan.commands, "group.retime");
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") event.currentTarget.blur();
                }}
              />
            </div>
            <div style={FIELD_STYLE}>
              <label htmlFor="group-duration">组时长 ms</label>
              <input
                id="group-duration"
                data-role="group-duration"
                key={`gd:${groupOfSelection.id}:${String(groupOfSelection.timing.duration)}`}
                type="number"
                min="1"
                step="10"
                defaultValue={String(groupOfSelection.timing.duration)}
                style={INPUT_STYLE}
                onBlur={(event) => {
                  const plan = planGroupRetime({
                    scene,
                    groupId: groupOfSelection.id,
                    timing: { start: groupOfSelection.timing.start, duration: Number(event.target.value) },
                  });
                  if (!plan.ok) {
                    reportCommandError("改组进出场", plan.reason);
                    return;
                  }
                  applyDocCommands(plan.commands, "group.retime");
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") event.currentTarget.blur();
                }}
              />
            </div>
            <button
              type="button"
              data-role="group-dissolve"
              title="解散后每个成员回到成组那一刻的时序"
              style={{ border: "var(--border-width) solid var(--color-border)", borderRadius: "4px", padding: "2px 8px", background: "var(--color-bg-control)", font: "inherit", cursor: "pointer" }}
              onClick={() => {
                const plan = planGroupDissolve({ scene, groupId: groupOfSelection.id });
                if (!plan.ok) {
                  reportCommandError("解散组", plan.reason);
                  return;
                }
                applyDocCommands(plan.commands, "group.dissolve");
              }}
            >
              解散组
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              data-role="element-group-create"
              disabled={blockedByOtherGroup}
              title={
                blockedByOtherGroup
                  ? "选中里有元素已在别的组，先解散那个组"
                  : "成组后点其中任一成员会选中整组；组内元素共用一段进出场"
              }
              style={{ border: "var(--border-width) solid var(--color-border)", borderRadius: "4px", padding: "2px 8px", background: "var(--color-bg-control)", font: "inherit", cursor: "pointer" }}
              onClick={() => {
                const plan = planGroupCreate({
                  scene,
                  elementIds: selectedElementIds,
                  groupId: nextGroupId(scene),
                });
                if (!plan.ok) {
                  reportCommandError("成组", plan.reason);
                  return;
                }
                applyDocCommands(plan.commands, "group.create");
              }}
            >
              成组 {String(selectedElementIds.length)} 个
            </button>
            <p data-role="element-group-hint" style={EMPTY_STYLE}>
              成组只改时间：组内元素共用一段进出场，位置仍各自独立（要对齐用上面的对齐按钮）。
            </p>
          </>
        )}
      </section>
    );

    return (
      <aside data-role="editor-inspectorpanel" style={PANEL_STYLE}>
        <section style={{ ...SECTION_STYLE, borderBottom: "var(--border-width) solid var(--color-border)" }}>
          <ArrangeBar />
        </section>
        {groupSection}
        <section
          data-role="element-actions-many"
          style={{ display: "flex", gap: "var(--space-2)", paddingBottom: "var(--space-2)" }}
        >
          <button
            type="button"
            data-role="element-remove-many"
            title="有任何一个锁定就整批拒绝，并点名是哪几个"
            style={{ border: "var(--border-width) solid var(--color-border)", borderRadius: "4px", padding: "2px 8px", background: "var(--color-bg-control)", font: "inherit", cursor: "pointer" }}
            onClick={() => {
              const plan = planElementRemoveMany({
                sceneId: scene.id,
                elements: scene.elements,
                elementIds: selectedElementIds,
              });
              if (!plan.ok) {
                reportCommandError("批量删除元素", plan.reason);
                return;
              }
              // 先把组名册修剪好再删：否则场景里会短暂存在"组指向已删元素"，schema 直接拒绝
              const prune = planGroupPrune({ scene, removedElementIds: selectedElementIds });
              const commands = prune === null ? plan.commands : [prune, ...plan.commands];
              // 删完清空选中：右栏还指着已删元素会显示上一次的快照
              if (applyDocCommands(commands, "element.remove")) select(null);
            }}
          >
            删除 {String(selectedElementIds.length)} 个
          </button>
          <button
            type="button"
            data-role="element-duplicate-many"
            title="每份副本按序号错开 0.02，整批是一次历史"
            style={{ border: "var(--border-width) solid var(--color-border)", borderRadius: "4px", padding: "2px 8px", background: "var(--color-bg-control)", font: "inherit", cursor: "pointer" }}
            onClick={() => {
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
                reportCommandError("批量复制元素", plan.reason);
                return;
              }
              const commands = plan.elements.map((element) => ({
                kind: "element.add" as const,
                sceneId: scene.id,
                element,
              }));
              // 复制后选中整批副本：用户下一步一定是挪位置或改内容
              if (applyDocCommands(commands, "element.add")) {
                selectMany(plan.elements.map((element) => element.id));
              }
            }}
          >
            复制 {String(selectedElementIds.length)} 个
          </button>
        </section>
        {hiddenSection}
        <p data-role="element-many-hint" style={EMPTY_STYLE}>
          已选中 {String(selectedElementIds.length)} 个元素（{selectedElements.map((element) => element.name ?? element.type).join("、")}）。
          整批位置用上面的对齐/分布；逐个微调请只选一个。
        </p>
      </aside>
    );
  }

  const elementId = selectedElement.id;
  return (
    <aside data-role="editor-inspectorpanel" style={PANEL_STYLE}>
      <InspectorTabBar
        active={activeTab}
        available={(["visual", "animation"] as InspectorTabId[]).concat(
          selectedElement.type === "text" ? ["text"] : [],
          audioEditor === null ? [] : ["audio"],
        )}
        onChange={setActiveTab}
      />
      <div data-role="inspector-tab-panel" data-tab="visual" style={tabPanelStyle(activeTab, "visual")}>
        {hiddenSection}
      </div>
      <div
        data-role="inspector-tab-panel"
        data-tab="animation"
        style={tabPanelStyle(activeTab, "animation")}
      >
      {keyframeEditor}
      <section
        data-role="entrance-animation"
        style={{ ...SECTION_STYLE, borderBottom: "var(--border-width) solid var(--color-border)" }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <span style={{ fontSize: "12px", color: "var(--color-text-muted)" }}>入场动画</span>
          <button
            type="button"
            data-role="animation-clear"
            title="删掉这个元素的全部动画轨（入场、退场与手加的关键帧）"
            onClick={() => {
              const commands = planClearEntranceCommands(selectedElement, scene);
              if (commands.length === 0) return;
              applyDocCommands(commands, "清除动画");
            }}
            style={{ border: "var(--border-width) solid var(--color-border)", borderRadius: "4px", padding: "0 6px", background: "var(--color-bg-control)", font: "inherit", fontSize: "12px", cursor: "pointer" }}
          >
            清除全部
          </button>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-1, 4px)" }}>
          {ENTRANCE_PRESETS.filter(
            // 打字机只对文字元素有意义；其余元素连按钮都不出现，免得点了没反应
            (preset) => preset.id !== "typewriter" || selectedElement.type === "text",
          ).map((preset) => (
            <button
              key={preset.id}
              type="button"
              data-role="entrance-preset"
              data-preset={preset.id}
              title={preset.hint + "（只改写元素头 600ms 的轨，与退场互不影响）"}
              onClick={() => {
                // 一次 applyDocCommands 提交整组命令，撤销一步回到点之前
                applyDocCommands(planEntranceCommands(preset.id, selectedElement, scene), preset.label);
              }}
              style={{ border: "var(--border-width) solid var(--color-border)", borderRadius: "4px", padding: "2px 8px", background: "var(--color-bg-control)", font: "inherit", cursor: "pointer" }}
            >
              {preset.label}
            </button>
          ))}
        </div>
        <span style={{ fontSize: "12px", color: "var(--color-text-muted)" }}>退场动画</span>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-1, 4px)" }}>
          {EXIT_PRESETS.filter(
            (preset) => preset.id !== "typewriter-out" || selectedElement.type === "text",
          ).map((preset) => (
            <button
              key={preset.id}
              type="button"
              data-role="exit-preset"
              data-preset={preset.id}
              title={preset.hint + "（只改写元素末尾 600ms 的轨，与入场互不影响）"}
              onClick={() => {
                applyDocCommands(planExitCommands(preset.id, selectedElement, scene), preset.label);
              }}
              style={{ border: "var(--border-width) solid var(--color-border)", borderRadius: "4px", padding: "2px 8px", background: "var(--color-bg-control)", font: "inherit", cursor: "pointer" }}
            >
              {preset.label}
            </button>
          ))}
        </div>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <span style={{ fontSize: "12px", color: "var(--color-text-muted)" }}>强调动画</span>
          <span style={{ fontSize: "11px", color: "var(--color-text-muted)" }}>
            在场期间反复播放，跟着时长走
          </span>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-1, 4px)" }}>
          {EMPHASIS_PRESETS.map((preset) => {
            const active = (selectedElement.emphasis ?? null) === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                data-role="emphasis-preset"
                data-preset={preset.id}
                data-active={active ? "true" : "false"}
                title={preset.hint + "（可再点一次取消）"}
                onClick={() => {
                  // 再点同一个 = 取消：面板上只有一个互斥状态，不需要额外的「无」按钮
                  applyDocCommands(
                    [
                      {
                        kind: "element.emphasis",
                        sceneId: scene.id,
                        elementId: selectedElement.id,
                        preset: active ? null : preset.id,
                      },
                    ],
                    active ? "取消强调" : preset.label,
                  );
                }}
                style={{
                  border: "var(--border-width) solid var(--color-border)",
                  borderRadius: "4px",
                  padding: "2px 8px",
                  background: active ? "var(--color-bg-selected, #e8f0fe)" : "transparent",
                  font: "inherit",
                  cursor: "pointer",
                }}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      </section>
      </div>
      <div data-role="inspector-tab-panel" data-tab="visual" style={tabPanelStyle(activeTab, "visual")}>
      <section style={{ ...SECTION_STYLE, borderBottom: "var(--border-width) solid var(--color-border)" }}>
        <ArrangeBar />
      </section>
      <section data-role="element-actions" style={{ display: "flex", gap: "var(--space-2)", paddingBottom: "var(--space-2)" }}>
        <button
          type="button"
          data-role="element-remove"
          style={{ border: "var(--border-width) solid var(--color-border)", borderRadius: "4px", padding: "2px 8px", background: "var(--color-bg-control)", font: "inherit", cursor: "pointer" }}
          onClick={() => {
            const plan = planElementRemove({ elements: scene.elements, elementId: elementId });
            if (!plan.ok) {
              reportCommandError("删除元素", plan.reason);
              return;
            }
            // 删完清空选中：右栏还指着已删元素会显示上一次的快照
            if (applyDocCommands([{ kind: "element.remove", sceneId: scene.id, elementId }], "element.remove")) {
              select(null);
            }
          }}
        >
          删除元素
        </button>
        <button
          type="button"
          data-role="element-lock"
          data-locked={selectedElement.locked ? "true" : "false"}
          title={selectedElement.locked ? "解锁后才能拖动/缩放/删除" : "锁定后拖动、缩放、删除都被拦住"}
          style={{ border: "var(--border-width) solid var(--color-border)", borderRadius: "4px", padding: "2px 8px", background: "var(--color-bg-control)", font: "inherit", cursor: "pointer" }}
          onClick={() => {
            const plan = planElementLock({
              elements: scene.elements,
              sceneId: scene.id,
              elementId,
              // 按钮是开关：点一下就把当前状态取反
              locked: !selectedElement.locked,
            });
            if (!plan.ok) {
              reportCommandError(selectedElement.locked ? "解锁元素" : "锁定元素", plan.reason);
              return;
            }
            // 不改选中：锁完还要继续看这个元素，清掉选中会让右栏瞬间变空态
            applyDocCommands([plan.command], "element.flags");
          }}
        >
          {selectedElement.locked ? "解锁" : "锁定"}
        </button>
        {getElementSpec(selectedElement.type)?.capabilities.croppable === true ? (
          <button
            type="button"
            data-role="element-crop"
            data-cropping={cropElementId === elementId ? "true" : "false"}
            title="进入裁剪：在元素框里拖一块区域，只有那一块留下；再拖一刀会继续往里裁"
            style={{ border: "var(--border-width) solid var(--color-border)", borderRadius: "4px", padding: "2px 8px", background: "var(--color-bg-control)", font: "inherit", cursor: "pointer" }}
            onClick={() => {
              // 再点一次退出（同一个按钮开/关），避免"进了裁剪不知道怎么出去"
              if (cropElementId === elementId) endCrop();
              else startCrop(elementId);
            }}
          >
            {cropElementId === elementId ? "退出裁剪" : "裁剪"}
          </button>
        ) : null}
        <button
          type="button"
          data-role="element-hide"
          data-hidden={selectedElement.hidden === true ? "true" : "false"}
          title="隐藏后画布、演示、播放与导出都不出现它；右栏「已隐藏」里可以点回来"
          style={{ border: "var(--border-width) solid var(--color-border)", borderRadius: "4px", padding: "2px 8px", background: "var(--color-bg-control)", font: "inherit", cursor: "pointer" }}
          onClick={() => {
            // 走 element.flags 而不是 element.patch：锁定与隐藏同属标记位，
            // 一条命令一套逆命令，撤销语义一致
            applyDocCommands(
              [
                {
                  kind: "element.flags",
                  sceneId: scene.id,
                  elementId,
                  hidden: selectedElement.hidden !== true,
                },
              ],
              "element.flags",
            );
          }}
        >
          {selectedElement.hidden === true ? "显示元素" : "隐藏元素"}
        </button>
        <button
          type="button"
          data-role="element-duplicate"
          title="复制一块同名元素，错开 0.02、落在最上层"
          style={{ border: "var(--border-width) solid var(--color-border)", borderRadius: "4px", padding: "2px 8px", background: "var(--color-bg-control)", font: "inherit", cursor: "pointer" }}
          onClick={() => {
            // 复制品要立刻能拖：新建后直接选中它，否则用户还得在画布上再点一次才找得到
            const plan = planElementDuplicate({
              elements: scene.elements,
              elementId,
              newElementId: uniqueElementId(scene, selectedElement.type),
            });
            if (!plan.ok) {
              reportCommandError("复制元素", plan.reason);
              return;
            }
            if (applyDocCommands([{ kind: "element.add", sceneId: scene.id, element: plan.element }], "element.add")) {
              select(plan.element.id);
            }
          }}
        >
          复制元素
        </button>
      </section>
      </div>
      <div data-role="inspector-tab-panel" data-tab="audio" style={tabPanelStyle(activeTab, "audio")}>
        {audioEditor}
      </div>
      {selectedElement.type === "text" ? (
        <div data-role="inspector-tab-panel" data-tab="text" style={tabPanelStyle(activeTab, "text")}>
          <TextRichSection element={selectedElement} />
        </div>
      ) : null}
      <div data-role="inspector-tab-panel" data-tab="visual" style={tabPanelStyle(activeTab, "visual")}>
      <Inspector
        element={selectedElement}
        type={selectedElement.type}
        onPatch={(key, value) => {
          patchField(elementId, key, value);
        }}
      />
      </div>
    </aside>
  );
}
