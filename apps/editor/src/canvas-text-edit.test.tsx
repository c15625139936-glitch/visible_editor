/**
 * 画布就地改字（`ELM-07`，jsdom）。
 *
 * jsdom 没有布局：`getBoundingClientRect` 恒 0，所以这里**只验行为**——
 * 双击进编辑、失焦提交一条命令、Esc 放弃、空串不接受。坐标/视觉由真机与
 * 视觉基线负责，不在 jsdom 里假装验证。
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import type { Doc } from "@repo/schema";
import { App } from "./App.tsx";
import { INITIAL_DOC } from "./fixture.ts";

let container: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => {
    root?.render(<App />);
  });
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  container.remove();
  root = null;
});

function hitFor(id: string): HTMLElement {
  const hit = document.querySelector<HTMLElement>(`[data-role="ui-element-hit"][data-element-id="${id}"]`);
  if (hit === null) throw new Error(`找不到元素命中层 ${id}`);
  return hit;
}

function doubleClick(el: HTMLElement): void {
  act(() => {
    el.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
  });
}

function editor(): HTMLTextAreaElement | null {
  return document.querySelector<HTMLTextAreaElement>('[data-role="element-text-editor"]');
}

function typeAndBlur(value: string): void {
  const area = editor();
  if (area === null) throw new Error("就地编辑器未出现");
  act(() => {
    area.value = value;
    area.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  });
}

/**
 * 画面上的字从哪读：命中层（`ui-element-hit`）是**空 div**，只负责指针事件，
 * 文字由 `SceneRenderer` 另画。所以这里退一步读整页文本，够用且不依赖内部结构。
 */
function screenText(): string {
  return document.body.textContent ?? "";
}

describe("ELM-07 双击就地改字", () => {
  it("双击文字元素出现就地编辑器，初值是当前文字", () => {
    doubleClick(hitFor("t1"));
    const area = editor();
    expect(area).not.toBeNull();
    expect(area?.value).toBe("第一幕：标题");
  });

  it("失焦提交写成一条 element.patch，撤销一次回到原文", () => {
    doubleClick(hitFor("t1"));
    typeAndBlur("改过的标题");
    expect(editor()).toBeNull();
    expect(screenText()).toContain("改过的标题");
    // 一条命令一次历史：撤销一次就回原文
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "z", metaKey: true, bubbles: true }));
    });
    expect(screenText()).toContain("第一幕：标题");
    expect(screenText()).not.toContain("改过的标题");
  });

  it("Esc 放弃编辑：文字保持原样", () => {
    doubleClick(hitFor("t1"));
    const area = editor();
    if (area === null) throw new Error("就地编辑器未出现");
    act(() => {
      area.value = "不该被写进去";
      area.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(editor()).toBeNull();
    expect(screenText()).toContain("第一幕：标题");
  });

  it("清空不接受（schema 里 text 是 min(1)）：按放弃处理，保留原文", () => {
    doubleClick(hitFor("t1"));
    typeAndBlur("   ");
    expect(editor()).toBeNull();
    expect(screenText()).toContain("第一幕：标题");
  });

  it("双击非文字元素不出现编辑器（不做成「打开属性面板」）", () => {
    doubleClick(hitFor("s1"));
    expect(editor()).toBeNull();
  });
});
