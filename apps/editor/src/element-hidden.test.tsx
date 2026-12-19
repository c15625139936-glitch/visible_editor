/**
 * T49 元素隐藏的整链路用例（jsdom）。
 *
 * 钉四件事：
 * 1. 点「隐藏元素」→ doc 里 hidden=true，按钮变成「显示元素」；
 * 2. 隐藏后画布上**没有**这块元素的 DOM（这里用文本元素的内容当证据）；
 * 3. 隐藏后右栏出现「已隐藏 1」列表 —— 这是唯一能把它找回来的入口
 *    （画布上既看不见也点不到，没有这条就等于永久删除）；
 * 4. 点「显示」→ hidden=false，列表消失，画布上重新出现。
 *
 * 与 schema / engine / renderer 的单测分工：那三层各自断言 hidden 的解析、
 * visible 折叠与"不产出 DOM"；这里只证明**编辑器里的接线没接错**。
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { safeParseDoc } from "@repo/schema";
import type { Doc } from "@repo/schema";
import { EditorProvider, useEditor } from "./app-provider.tsx";
import { CanvasArea } from "./CanvasArea.tsx";
import { InspectorPanel } from "./InspectorPanel.tsx";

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

/** 只有一块文本元素的最小文档，文本内容独一无二，便于在 DOM 里找它 */
function makeDoc(): Doc {
  // 走 parse 而不是手写字面量 + as Doc：schema 有默认值（fontFamily/color/…），
  // 手写会漏，`as Doc` 又会把漏掉的部分硬掰过去，类型检查就白做了
  const raw = {
    version: 1,
    id: "doc-t49",
    title: "T49 隐藏",
    canvas: { width: 1920, height: 1080, background: "#FFFFFF", fps: 30 },
    scenes: [
      {
        id: "s1",
        name: "S1",
        duration: 3000,
        background: "#FFFFFF",
        elements: [
          {
            id: "t1",
            type: "text",
            name: "标题",
            text: "隐藏我试试",
            transform: { x: 0.1, y: 0.1, width: 0.4, height: 0.2, rotation: 0 },
            timing: { start: 0, duration: 3000 },
            style: { fontSize: 32, align: "left" },
          },
        ],
        audio: [],
        animations: [],
      },
    ],
  };
  const parsed = safeParseDoc(raw);
  if (!parsed.success) throw new Error("fixture 不合法：" + JSON.stringify(parsed.error.issues));
  return parsed.data;
}

/** 把 doc 读出来做断言用：不依赖 DOM 文本 */
let docRef: Doc | null = null;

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
        initialSelectedId: "t1",
        children: createElement(
          "div",
          null,
          createElement(DocProbe),
          createElement(CanvasArea),
          createElement(InspectorPanel),
        ),
      }),
    );
  });
}

function button(role: string): HTMLButtonElement | null {
  return container.querySelector<HTMLButtonElement>(`[data-role="${role}"]`);
}

function click(role: string): void {
  const target = button(role);
  if (target === null) throw new Error(`找不到按钮：${role}`);
  act(() => {
    target.click();
  });
}

/**
 * 只认画布里的文本元素节点，不看整页 textContent：
 * 右栏 Inspector 的文本框里也带着这段文字，用整页文本会得到假阳性。
 */
function canvasHasText(): boolean {
  return container.querySelector('[data-role="element-text"]') !== null;
}

function hiddenCount(): number {
  return container.querySelectorAll('[data-role="hidden-element-show"]').length;
}

describe("T49 隐藏元素", () => {
  it("点「隐藏元素」→ doc.hidden=true，按钮变「显示元素」，画布上不再有它", () => {
    mount(makeDoc());
    expect(canvasHasText()).toBe(true);
    expect(button("element-hide")?.textContent).toBe("隐藏元素");

    click("element-hide");

    expect(docRef?.scenes[0]?.elements[0]?.hidden).toBe(true);
    expect(button("element-hide")?.textContent).toBe("显示元素");
    // 画布：文本内容消失（引擎把 hidden 折进 visible，渲染器不产出 DOM）
    expect(canvasHasText()).toBe(false);
  });

  it("隐藏后出现「已隐藏 1」列表，点「显示」能把它找回来", () => {
    mount(makeDoc());
    expect(hiddenCount()).toBe(0);

    click("element-hide");
    expect(hiddenCount()).toBe(1);
    expect(container.textContent).toContain("已隐藏 1");

    click("hidden-element-show");

    expect(docRef?.scenes[0]?.elements[0]?.hidden).toBe(false);
    expect(hiddenCount()).toBe(0);
    expect(canvasHasText()).toBe(true);
  });

  it("隐藏元素不在画布上，但仍在 doc 里（隐藏 ≠ 删除）", () => {
    mount(makeDoc());
    click("element-hide");
    expect(docRef?.scenes[0]?.elements).toHaveLength(1);
  });
});
