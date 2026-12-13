/**
 * L4-c 关键帧改值（jsdom）。
 *
 * 三层各钉一条：映射函数（时刻必须折成**轨内** t，少减元素起点就会整体偏移）、
 * 组件层（单击圆点抛出选中目标）、宿主层（右栏出现数值框并走 `keyframe.setValue`）。
 * 元素故意设 `timing.start = 500`：这样「漏减元素起点」的写法会立刻算错。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { Timeline, keyframeSetValueCommand, readKeyframeValue } from "@repo/editor-ui";
import type { KeyframeSelection } from "@repo/editor-ui";
import { EditorProvider, useEditor } from "./app-provider.tsx";
import { InspectorPanel } from "./InspectorPanel.tsx";
import { TimelineBar } from "./TimelineBar.tsx";
import { INITIAL_DOC } from "./fixture.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root | null = null;
let latest: ReturnType<typeof useEditor> | null = null;

function Probe(): null {
  latest = useEditor();
  return null;
}

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  latest = null;
});

afterEach(() => {
  const mounted = root;
  act(() => {
    mounted?.unmount();
  });
  root = null;
  container.remove();
});

/** 首场景首元素：起点 500ms，x 轨两帧 t=0 / t=1000 */
function docWithTrack(): { doc: typeof INITIAL_DOC; sceneId: string; elementId: string } {
  const first = INITIAL_DOC.scenes[0];
  if (first === undefined) throw new Error("fixture 无场景");
  const element = first.elements[0];
  if (element === undefined) throw new Error("fixture 无元素");
  const timing = { start: 500, duration: 2000 };
  const doc = {
    ...INITIAL_DOC,
    scenes: INITIAL_DOC.scenes.map((scene) =>
      scene.id === first.id
        ? {
            ...scene,
            elements: scene.elements.map((item) =>
              item.id === element.id ? { ...item, timing } : item,
            ),
            animations: [
              {
                targetId: element.id,
                property: "x" as const,
                keyframes: [
                  { t: 0, value: 0.1, easing: "linear" as const },
                  { t: 1000, value: 0.5, easing: "linear" as const },
                ],
              },
            ],
          }
        : scene,
    ),
  };
  return { doc, sceneId: first.id, elementId: element.id };
}

function fire(node: Element | null, type: string): void {
  if (node === null) throw new Error("目标节点不存在");
  act(() => {
    node.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));
  });
}

describe("L4-c 映射函数", () => {
  it("命令 atMs 是轨内时刻（元素起点 500 也要减掉）", () => {
    const { doc, sceneId, elementId } = docWithTrack();
    const sel: KeyframeSelection = { sceneId, elementId, property: "x", atMs: 500 };
    const mapped = keyframeSetValueCommand(doc, { ...sel, value: 0.3 });
    expect(mapped.ok).toBe(true);
    if (!mapped.ok) return;
    const command = mapped.commands[0];
    expect(command?.kind).toBe("keyframe.setValue");
    if (command?.kind !== "keyframe.setValue") return;
    expect(command.atMs).toBe(0);
    expect(command.value).toBe(0.3);
    expect(command.property).toBe("x");
  });

  it("与当前值相同 → 不发命令", () => {
    const { doc, sceneId, elementId } = docWithTrack();
    const sel: KeyframeSelection = { sceneId, elementId, property: "x", atMs: 500 };
    const mapped = keyframeSetValueCommand(doc, { ...sel, value: 0.1 });
    expect(mapped.ok).toBe(true);
    if (!mapped.ok) return;
    expect(mapped.commands).toHaveLength(0);
  });

  it("时刻不命中 / 非有限数字 → 拒绝并给措辞", () => {
    const { doc, sceneId, elementId } = docWithTrack();
    const sel: KeyframeSelection = { sceneId, elementId, property: "x", atMs: 500 };
    const missing = keyframeSetValueCommand(doc, { ...sel, atMs: 999, value: 0.3 });
    expect(missing.ok).toBe(false);
    if (missing.ok) return;
    expect(missing.reason).toContain("没有关键帧");
    const bad = keyframeSetValueCommand(doc, { ...sel, value: Number.NaN });
    expect(bad.ok).toBe(false);
  });

  it("readKeyframeValue 读回当前帧值，失效时给 null", () => {
    const { doc, sceneId, elementId } = docWithTrack();
    const sel: KeyframeSelection = { sceneId, elementId, property: "x", atMs: 500 };
    expect(readKeyframeValue(doc, sel)).toBe(0.1);
    expect(readKeyframeValue(doc, { ...sel, atMs: 999999 })).toBeNull();
  });
});

describe("L4-c 宿主闭环", () => {
  it("单击圆点 → 面板出现数值框；改值并失焦 → doc 更新，一步可撤销", () => {
    const { doc, sceneId } = docWithTrack();
    const onSelect = vi.fn();
    root = createRoot(container);
    act(() => {
      root?.render(
        createElement(Timeline, {
          doc,
          selectedSceneId: sceneId,
          pxPerMs: 0.08,
          viewportPx: 800,
          onKeyframeSelect: onSelect,
        }),
      );
    });
    const dot = container.querySelector('[data-role="timeline-block"][data-kind="keyframe"]');
    fire(dot, "click");
    expect(onSelect).toHaveBeenCalledTimes(1);
    const target = onSelect.mock.calls[0]?.[0] as KeyframeSelection;
    expect(target.property).toBe("x");
    expect(target.atMs).toBe(500);
    const mounted = root;
    act(() => {
      mounted?.unmount();
    });
    root = null;

    container.remove();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        createElement(EditorProvider, {
          initialDoc: doc,
          children: [
            createElement(TimelineBar, { key: "bar" }),
            createElement(InspectorPanel, { key: "panel" }),
            createElement(Probe, { key: "probe" }),
          ],
        }),
      );
    });

    const dot2 = container.querySelector('[data-role="timeline-block"][data-kind="keyframe"]');
    fire(dot2, "click");
    expect(container.querySelector('[data-role="keyframe-editor"]')).not.toBeNull();
    const input = container.querySelector('[data-role="keyframe-value"]');
    expect(input).not.toBeNull();
    if (!(input instanceof HTMLInputElement)) throw new Error("数值框不是 input");
    expect(input.value).toBe("0.1");

    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    if (setter === undefined) throw new Error("value setter 缺失");
    act(() => {
      setter.call(input, "0.42");
      input.dispatchEvent(new Event("focusout", { bubbles: true }));
    });

    const current = latest;
    if (current === null) throw new Error("Probe 未取到 context");
    const track = current.doc.scenes[0]?.animations[0];
    expect(track?.keyframes[0]?.value).toBe(0.42);
    expect(track?.keyframes[0]?.t).toBe(0);
    expect(track?.keyframes).toHaveLength(2);
    expect(current.canUndo).toBe(true);
  });
});
