/**
 * L4-a 关键帧 UI 接线用例（jsdom）。
 *
 * 钉住两条入口在组件层真的挂上了：双击元素块 → onKeyframeAdd；右键关键帧块 → onKeyframeRemove。
 * offsetX 在 jsdom 里恒 0，所以只断言「落在块区间内」，不断言精确毫秒。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { Timeline } from "@repo/editor-ui";
import { INITIAL_DOC } from "./fixture.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  const mounted = root;
  act(() => {
    mounted?.unmount();
  });
  root = null;
  container.remove();
});

/** 首场景首元素加一条 x 轨，两帧：t=0 与 t=1000 */
function docWithTrack(): { doc: typeof INITIAL_DOC; sceneId: string; elementId: string } {
  const first = INITIAL_DOC.scenes[0];
  if (first === undefined) throw new Error("fixture 无场景");
  const element = first.elements[0];
  if (element === undefined) throw new Error("fixture 无元素");
  const doc = {
    ...INITIAL_DOC,
    scenes: INITIAL_DOC.scenes.map((scene) =>
      scene.id === first.id
        ? {
            ...scene,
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

function renderTimeline(
  doc: typeof INITIAL_DOC,
  sceneId: string,
  handlers: { onAdd?: (target: unknown) => void; onRemove?: (target: unknown) => void },
): void {
  const mounted = root;
  act(() => {
    mounted?.render(
      createElement(Timeline, {
        doc,
        selectedSceneId: sceneId,
        pxPerMs: 0.08,
        viewportPx: 800,
        onKeyframeAdd: handlers.onAdd,
        onKeyframeRemove: handlers.onRemove,
      }),
    );
  });
}

function fire(node: Element | null, type: string): void {
  if (node === null) throw new Error("目标节点不存在");
  act(() => {
    node.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));
  });
}

describe("L4-a 关键帧入口接线", () => {
  it("双击元素块 → 抛 onKeyframeAdd，时刻落在块区间内", () => {
    const { doc, sceneId, elementId } = docWithTrack();
    const onAdd = vi.fn();
    renderTimeline(doc, sceneId, { onAdd });
    const block = container.querySelector('[data-role="timeline-block"][data-kind="element"]');
    expect(block).not.toBeNull();
    fire(block, "dblclick");
    expect(onAdd).toHaveBeenCalledTimes(1);
    const target = onAdd.mock.calls[0]?.[0] as { sceneId: string; elementId: string; atMs: number };
    expect(target.sceneId).toBe(sceneId);
    expect(["t1", elementId]).toContain(target.elementId);
    expect(target.atMs).toBeGreaterThanOrEqual(0);
  });

  it("右键关键帧块 → 抛 onKeyframeRemove，带属性与时刻", () => {
    const { doc, sceneId } = docWithTrack();
    const onRemove = vi.fn();
    renderTimeline(doc, sceneId, { onRemove });
    const dot = container.querySelector('[data-role="timeline-block"][data-kind="keyframe"]');
    expect(dot).not.toBeNull();
    fire(dot, "contextmenu");
    expect(onRemove).toHaveBeenCalledTimes(1);
    const target = onRemove.mock.calls[0]?.[0] as { property: string; atMs: number };
    expect(target.property).toBe("x");
    expect(Number.isInteger(target.atMs)).toBe(true);
  });

  it("不给回调时右键不抛错，键帧块仍在", () => {
    const { doc, sceneId } = docWithTrack();
    renderTimeline(doc, sceneId, {});
    const dot = container.querySelector('[data-role="timeline-block"][data-kind="keyframe"]');
    fire(dot, "contextmenu");
    expect(container.querySelector('[data-role="timeline-block"][data-kind="keyframe"]')).not.toBeNull();
  });
});

describe("L4-b 关键帧行双击", () => {
  function docWithTwoTracks(): typeof INITIAL_DOC {
    const base = docWithTrack().doc;
    const first = base.scenes[0];
    if (first === undefined) throw new Error("fixture 无场景");
    const element = first.elements[0];
    if (element === undefined) throw new Error("fixture 无元素");
    return {
      ...base,
      scenes: base.scenes.map((scene) =>
        scene.id === first.id
          ? {
              ...scene,
              animations: [
                ...scene.animations,
                {
                  targetId: element.id,
                  property: "opacity" as const,
                  keyframes: [
                    { t: 0, value: 0, easing: "linear" as const },
                    { t: 300, value: 1, easing: "linear" as const },
                  ],
                },
              ],
            }
          : scene,
      ),
    };
  }

  it("双击关键帧行 → onKeyframeAdd 带该行属性", () => {
    const { sceneId, elementId } = docWithTrack();
    const doc = docWithTwoTracks();
    const onAdd = vi.fn();
    renderTimeline(doc, sceneId, { onAdd });
    expect(container.querySelectorAll('[data-role="timeline-row"]').length).toBeGreaterThanOrEqual(3);
    const row = container.querySelector(
      '[data-role="timeline-row"][data-keyframe-property="opacity"]',
    );
    expect(row).not.toBeNull();
    fire(row, "dblclick");
    expect(onAdd).toHaveBeenCalledTimes(1);
    const target = onAdd.mock.calls[0]?.[0] as {
      sceneId: string;
      elementId: string;
      atMs: number;
      property?: string;
    };
    expect(target.property).toBe("opacity");
    expect(target.sceneId).toBe(sceneId);
    expect(target.elementId).toBe(elementId);
    expect(Number.isInteger(target.atMs)).toBe(true);
  });

  it("双击普通元素行不抢加帧，交回元素块语义", () => {
    const doc = docWithTwoTracks();
    const { sceneId } = docWithTrack();
    const onAdd = vi.fn();
    renderTimeline(doc, sceneId, { onAdd });
    const plain = container.querySelector('[data-role="timeline-row"][data-row-kind="plain"]');
    expect(plain).not.toBeNull();
    fire(plain, "dblclick");
    expect(onAdd).not.toHaveBeenCalled();
  });
});
