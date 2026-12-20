/**
 * 场景转场 UI 的整链路用例（jsdom）：下拉 → 命令 → 文档 → 撤销。
 *
 * 与其它属性面板用例不同的地方：这一块只在**未选中元素**时出现（PPT 里"点页面空白
 * = 页面设置"的心智），所以挂载时 `initialSelectedId` 必须是 null，否则测的是一块
 * 根本不该出现的 UI。
 *
 * 四条判据：① 下拉有 8 项；② 选"淡入淡出"落库成 `{kind:"fade",durationMs:600}`；
 * ③ 时长框改成 900 后文档跟着变；④ 选回"无"把 transition 键删掉，且一次 Ctrl+Z 能回去。
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { safeParseDoc } from "@repo/schema";
import type { Doc } from "@repo/schema";
import { EditorProvider, useEditor } from "./app-provider.tsx";
import { InspectorPanel } from "./InspectorPanel.tsx";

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
    id: "doc-a05",
    title: "A-05 转场",
    canvas: { width: 1920, height: 1080, background: "#FFFFFF", fps: 30 },
    scenes: [
      { id: "s1", name: "开场", duration: 3000, background: "#FFFFFF", elements: [], audio: [], animations: [] },
      { id: "s2", name: "第二幕", duration: 3000, background: "#FFFFFF", elements: [], audio: [], animations: [] },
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

function mount(doc: Doc): void {
  docRef = null;
  act(() => {
    root?.render(
      createElement(EditorProvider, {
        initialDoc: doc,
        initialSelectedId: null,
        children: createElement("div", null, createElement(DocProbe), createElement(InspectorPanel)),
      }),
    );
  });
}

function kindSelect(): HTMLSelectElement {
  const select = container.querySelector<HTMLSelectElement>('[data-role="scene-transition-kind"]');
  if (select === null) throw new Error("找不到转场下拉");
  return select;
}

function changeSelect(value: string): void {
  const select = kindSelect();
  act(() => {
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

function durationInput(): HTMLInputElement | null {
  return container.querySelector<HTMLInputElement>('[data-role="scene-transition-duration"]');
}

function undo(): void {
  act(() => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true }));
  });
}

describe("A-05 场景转场（右栏 · 未选中元素）", () => {
  it("未选中元素时出现「场景设置」，下拉 8 项，默认「无」且没有时长框", () => {
    mount(makeDoc());
    expect(container.querySelector('[data-role="scene-settings"]')).not.toBeNull();
    const options = [...kindSelect().querySelectorAll("option")].map((option) => option.value);
    expect(options).toEqual([
      "none",
      "fade",
      "push-left",
      "push-right",
      "push-up",
      "push-down",
      "zoom",
      "wipe",
    ]);
    expect(kindSelect().value).toBe("none");
    // 没有转场就不该有"时长"这个旋钮（设一个不生效的数字最容易误导）
    expect(durationInput()).toBeNull();
  });

  it("选「淡入淡出」：写在当前场景（默认第一幕），默认时长 600，时长框出现", () => {
    mount(makeDoc());
    changeSelect("fade");
    expect(docRef?.scenes[0]?.transition).toEqual({ kind: "fade", durationMs: 600 });
    expect(docRef?.scenes[1]?.transition).toBeUndefined();
    expect(durationInput()?.value).toBe("600");
  });

  it("第一幕设了转场：界面明确提示「不生效」（运行时忽略，不拦写入）", () => {
    mount(makeDoc());
    changeSelect("fade");
    const hint = container.querySelector('[data-role="scene-transition-first-hint"]');
    expect(hint).not.toBeNull();
    expect(hint?.textContent).toContain("不生效");
  });

  it("改时长 900：文档跟着变；一次 Ctrl+Z 回到 600", () => {
    mount(makeDoc());
    changeSelect("push-left");
    const input = durationInput();
    if (input === null) throw new Error("时长框没出现");
    act(() => {
      input.value = "900";
      // React 的 onBlur 挂的是 focusout（blur 不冒泡，合成事件收不到）
      input.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    });
    expect(docRef?.scenes[0]?.transition).toEqual({ kind: "push-left", durationMs: 900 });
    undo();
    expect(docRef?.scenes[0]?.transition).toEqual({ kind: "push-left", durationMs: 600 });
  });

  it("选回「无」：transition 键被删掉，撤销能回来", () => {
    mount(makeDoc());
    changeSelect("wipe");
    expect(docRef?.scenes[0]?.transition).toEqual({ kind: "wipe", durationMs: 600 });
    changeSelect("none");
    expect(docRef?.scenes[0] !== undefined && "transition" in docRef.scenes[0]).toBe(false);
    undo();
    expect(docRef?.scenes[0]?.transition).toEqual({ kind: "wipe", durationMs: 600 });
  });
});
