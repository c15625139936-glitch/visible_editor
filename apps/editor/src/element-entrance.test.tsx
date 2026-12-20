/**
 * T53 入场动画的整链路用例（jsdom）：按钮 → 命令 → 文档 → 撤销。
 *
 * 钉四件事：
 * 1. 右栏有 8 个预设 + 清除；
 * 2. 点「淡入」真的往 `scene.animations` 写了一条 opacity 轨（0 → 1）；
 * 3. 换预设（淡入 → 放大）是**接管**而不是叠加：opacity 轨消失、scale 轨出现；
 * 4. 上面这两步各自只算一步历史——一次 Ctrl+Z 就回到换之前。
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { safeParseDoc } from "@repo/schema";
import type { Doc } from "@repo/schema";
import { EditorProvider, useEditor } from "./app-provider.tsx";
import { InspectorPanel } from "./InspectorPanel.tsx";
import { ENTRANCE_PRESETS, EXIT_PRESETS } from "./entrance-animation.ts";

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
    id: "doc-t53",
    title: "T53 入场动画",
    canvas: { width: 1920, height: 1080, background: "#FFFFFF", fps: 30 },
    scenes: [
      {
        id: "s1",
        name: "S1",
        duration: 3000,
        background: "#FFFFFF",
        elements: [
          {
            id: "txt1",
            type: "text",
            name: "标题",
            text: "入场",
            transform: { x: 0.2, y: 0.3, width: 0.4, height: 0.12, rotation: 0 },
            timing: { start: 0, duration: 2000 },
            style: { fontSize: 32, align: "left" },
          },
          {
            id: "img1",
            type: "image",
            name: "图",
            src: "https://example.com/a.png",
            fit: "cover",
            transform: { x: 0.1, y: 0.7, width: 0.3, height: 0.2, rotation: 0 },
            timing: { start: 0, duration: 2000 },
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

function mount(doc: Doc, selectedId = "txt1"): void {
  docRef = null;
  act(() => {
    root?.render(
      createElement(EditorProvider, {
        initialDoc: doc,
        initialSelectedId: selectedId,
        children: createElement("div", null, createElement(DocProbe), createElement(InspectorPanel)),
      }),
    );
  });
}

function presetButtons(): HTMLButtonElement[] {
  return [...container.querySelectorAll<HTMLButtonElement>('[data-role="entrance-preset"]')];
}

function exitButtons(): HTMLButtonElement[] {
  return [...container.querySelectorAll<HTMLButtonElement>('[data-role="exit-preset"]')];
}

function clickPreset(preset: string): void {
  const target = container.querySelector<HTMLButtonElement>(`[data-preset="${preset}"]`);
  if (target === null) throw new Error(`找不到预设按钮：${preset}`);
  act(() => {
    target.click();
  });
}

function tracks(): Doc["scenes"][number]["animations"] {
  return docRef?.scenes[0]?.animations ?? [];
}

function undo(): void {
  act(() => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true }));
  });
}

describe("T53 入场动画（右栏）", () => {
  it("选中文字元素后右栏出现全部预设按钮与「清除」", () => {
    mount(makeDoc());
    expect(presetButtons()).toHaveLength(ENTRANCE_PRESETS.length);
    expect(container.querySelector('[data-role="animation-clear"]')).not.toBeNull();
  });

  it("图片元素没有「打字机」（没有字可打），但保留其余预设", () => {
    mount(makeDoc(), "img1");
    expect(presetButtons()).toHaveLength(ENTRANCE_PRESETS.length - 1);
    expect(container.querySelector('[data-preset="typewriter"]')).toBeNull();
    expect(container.querySelector('[data-preset="wipe"]')).not.toBeNull();
  });

  it("点「擦除」：wipe 轨落库（0 → 1）", () => {
    mount(makeDoc());
    clickPreset("wipe");
    expect(tracks().map((track) => track.property)).toEqual(["wipe"]);
    expect(tracks()[0]?.keyframes.map((frame) => frame.value)).toEqual([0, 1]);
  });

  it("点「打字机」：文字元素落 reveal 轨，一次 Ctrl+Z 清空", () => {
    mount(makeDoc());
    clickPreset("typewriter");
    expect(tracks().map((track) => track.property)).toEqual(["reveal"]);
    undo();
    expect(tracks()).toHaveLength(0);
  });

  it("点「淡入」：opacity 轨落库（0 → 元素透明度），一次 Ctrl+Z 清空", () => {
    mount(makeDoc());
    clickPreset("fade");

    const [track] = tracks();
    expect(track?.targetId).toBe("txt1");
    expect(track?.property).toBe("opacity");
    expect(track?.keyframes.map((frame) => frame.t)).toEqual([0, 600]);
    expect(track?.keyframes.map((frame) => frame.value)).toEqual([0, 1]);

    undo();
    expect(tracks()).toHaveLength(0);
  });

  it("换预设是接管：淡入 → 放大后只剩 scale 轨，一次 Ctrl+Z 回到只剩 opacity", () => {
    mount(makeDoc());
    clickPreset("fade");
    clickPreset("zoom-in");

    expect(tracks().map((track) => track.property)).toEqual(["scale"]);
    expect(tracks()[0]?.keyframes.map((frame) => frame.value)).toEqual([0.6, 1]);

    // 删旧轨 + 加新轨是同一次 applyDocCommands → 一步历史
    undo();
    expect(tracks().map((track) => track.property)).toEqual(["opacity"]);
  });

  it("退场动画：文字元素有全部 10 个按钮", () => {
    mount(makeDoc());
    expect(exitButtons()).toHaveLength(EXIT_PRESETS.length);
  });

  // 同一个 root 里换选中元素不会重置 Provider 状态（T52 起的老坑），所以另起一个 it
  it("退场动画：图片元素没有「打字机出」，但保留「擦除出」", () => {
    mount(makeDoc(), "img1");
    expect(exitButtons()).toHaveLength(EXIT_PRESETS.length - 1);
    expect(container.querySelector('[data-preset="typewriter-out"]')).toBeNull();
    expect(container.querySelector('[data-preset="wipe-out"]')).not.toBeNull();
  });

  it("点「淡出」：opacity 轨写在元素末尾 600ms（2000−600=1400 起）", () => {
    mount(makeDoc());
    clickPreset("fade-out");
    const [track] = tracks();
    expect(track?.property).toBe("opacity");
    expect(track?.keyframes.map((frame) => frame.t)).toEqual([1400, 2000]);
    expect(track?.keyframes.map((frame) => frame.value)).toEqual([1, 0]);
  });

  it("淡入 + 淡出合成同一条四帧轨（一个属性只有一条轨），一次撤销只退掉淡出", () => {
    mount(makeDoc());
    clickPreset("fade");
    clickPreset("fade-out");

    const [track] = tracks();
    expect(tracks()).toHaveLength(1);
    expect(track?.keyframes.map((frame) => frame.t)).toEqual([0, 600, 1400, 2000]);
    expect(track?.keyframes.map((frame) => frame.value)).toEqual([0, 1, 1, 0]);

    undo();
    expect(tracks()[0]?.keyframes.map((frame) => frame.t)).toEqual([0, 600]);
  });

  it("「清除全部」删掉这个元素的全部轨", () => {
    mount(makeDoc());
    clickPreset("slide-up");
    expect(tracks().map((track) => track.property)).toEqual(["y"]);

    const clear = container.querySelector<HTMLButtonElement>('[data-role="animation-clear"]');
    act(() => {
      clear?.click();
    });
    expect(tracks()).toHaveLength(0);
  });
});
