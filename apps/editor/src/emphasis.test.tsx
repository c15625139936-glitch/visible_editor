/**
 * 强调动画右侧面板（`A-03`）：按钮 → 命令 → 文档 → 撤销。
 *
 * 钉四件事：
 * 1. 四个预设都在，且都带 `data-active` 供界面回读；
 * 2. 点一下写入文档、按钮变高亮；
 * 3. 再点同一个 = 取消，字段被删掉（不是写 null）；
 * 4. 一次 Ctrl+Z 回到点之前。
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { safeParseDoc } from "@repo/schema";
import type { Doc } from "@repo/schema";
import { EditorProvider, useEditor } from "./app-provider.tsx";
import { InspectorPanel } from "./InspectorPanel.tsx";
import { EMPHASIS_PRESETS } from "./entrance-animation.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root | null = null;
let docRef: Doc | null = null;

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

function makeDoc(): Doc {
  const parsed = safeParseDoc({
    version: 1,
    id: "doc-a03",
    title: "A03 强调",
    canvas: { width: 1920, height: 1080, background: "#FFFFFF", fps: 30 },
    scenes: [
      {
        id: "s1",
        name: "S1",
        duration: 4000,
        background: "#FFFFFF",
        elements: [
          {
            id: "img1",
            type: "image",
            name: "图",
            src: "https://example.com/a.png",
            fit: "cover",
            transform: { x: 0.2, y: 0.3, width: 0.4, height: 0.2, rotation: 0 },
            timing: { start: 0, duration: 3000 },
          },
        ],
        audio: [],
        animations: [],
      },
    ],
  });
  if (!parsed.success) throw new Error("fixture 不合法：" + JSON.stringify(parsed.error.issues));
  return parsed.data;
}

function DocProbe(): null {
  const { doc } = useEditor();
  docRef = doc;
  return null;
}

function mount(): void {
  docRef = null;
  act(() => {
    root?.render(
      createElement(EditorProvider, {
        initialDoc: makeDoc(),
        initialSelectedId: "img1",
        children: createElement("div", null, createElement(DocProbe), createElement(InspectorPanel)),
      }),
    );
  });
}

function buttons(): HTMLButtonElement[] {
  return [...container.querySelectorAll<HTMLButtonElement>('[data-role="emphasis-preset"]')];
}

function click(preset: string): void {
  const target = container.querySelector<HTMLButtonElement>(`[data-role="emphasis-preset"][data-preset="${preset}"]`);
  if (target === null) throw new Error(`找不到强调按钮：${preset}`);
  act(() => {
    target.click();
  });
}

function emphasisOf(): string | undefined {
  return docRef?.scenes[0]?.elements[0]?.emphasis;
}

describe("A-03 强调动画（右栏）", () => {
  it("四个预设都在，初始无高亮", () => {
    mount();
    expect(buttons()).toHaveLength(EMPHASIS_PRESETS.length);
    expect(buttons().map((b) => b.dataset.preset)).toEqual(["pulse", "shake", "blink", "float"]);
    expect(buttons().every((b) => b.dataset.active === "false")).toBe(true);
  });

  it("点「脉冲」写入文档，按钮变高亮且只有它高亮", () => {
    mount();
    click("pulse");
    expect(emphasisOf()).toBe("pulse");
    const active = buttons().filter((b) => b.dataset.active === "true");
    expect(active.map((b) => b.dataset.preset)).toEqual(["pulse"]);
  });

  it("换「闪烁」是替换不是叠加（只有一个活跃）", () => {
    mount();
    click("pulse");
    click("blink");
    expect(emphasisOf()).toBe("blink");
    expect(buttons().filter((b) => b.dataset.active === "true")).toHaveLength(1);
  });

  it("再点同一个 = 取消，字段被删掉", () => {
    mount();
    click("pulse");
    click("pulse");
    expect(emphasisOf()).toBeUndefined();
    expect("emphasis" in (docRef?.scenes[0]?.elements[0] ?? {})).toBe(false);
    expect(buttons().every((b) => b.dataset.active === "false")).toBe(true);
  });

  it("一次 Ctrl+Z 回到点之前", () => {
    mount();
    click("float");
    expect(emphasisOf()).toBe("float");
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true }));
    });
    expect(emphasisOf()).toBeUndefined();
  });
});
