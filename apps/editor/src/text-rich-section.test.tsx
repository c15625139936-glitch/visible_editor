/**
 * 右栏富文本区（E-03，jsdom）：预置按钮与分段列表都要真的落到文档上。
 *
 * 只验行为，不验排版（jsdom 没有布局）。五条：
 * ① 选中文字元素才出现该区（选形状不出现）；
 * ② 点「标题」→ 画布文字字号 72 / 字重 700；撤销一步回到 48 / 400（说明一次操作只压一格历史）；
 * ③ 点 B → 整段拆成分段，文字一模一样；再点一次字重回落；
 * ④ 改第 1 段文字并失焦 → 画布整段跟着变（text 由命令同步）；
 * ⑤ 「＋ 分段」→ 两段，拼接等于画布文字。
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { safeParseDoc } from "@repo/schema";
import type { Doc } from "@repo/schema";
import { EditorProvider } from "./app-provider.tsx";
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

function makeDoc(): Doc {
  const raw = {
    version: 1,
    id: "doc-e03",
    title: "E-03 富文本",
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
            text: "第一幕：标题",
            transform: { x: 0.1, y: 0.1, width: 0.6, height: 0.2, rotation: 0 },
            timing: { start: 0, duration: 3000 },
            style: { fontSize: 48, align: "left" },
          },
          {
            id: "s2",
            type: "shape",
            shape: "rect",
            transform: { x: 0.1, y: 0.5, width: 0.2, height: 0.2, rotation: 0 },
            timing: { start: 0, duration: 3000 },
          },
        ],
        audio: [],
        animations: [],
      },
    ],
  };
  const parsed = safeParseDoc(raw);
  if (!parsed.success) throw new Error(`fixture 不合法：${JSON.stringify(parsed.error.issues)}`);
  return parsed.data;
}

function mount(selectedId: string): void {
  act(() => {
    root?.render(
      createElement(EditorProvider, {
        initialDoc: makeDoc(),
        initialSelectedId: selectedId,
        children: createElement(
          "div",
          null,
          createElement(CanvasArea),
          createElement(InspectorPanel),
        ),
      }),
    );
  });
}

function richSection(): HTMLElement | null {
  return container.querySelector<HTMLElement>('[data-role="text-rich"]');
}

function textNode(id = "t1"): HTMLElement {
  const node = container.querySelector<HTMLElement>(
    `[data-element-id="${id}"] [data-role="element-text"]`,
  );
  if (node === null) throw new Error(`找不到文字节点 ${id}`);
  return node;
}

function click(selector: string): void {
  const target = container.querySelector<HTMLElement>(selector);
  if (target === null) throw new Error(`找不到：${selector}`);
  act(() => {
    target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
}

function undo(): void {
  act(() => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "z", metaKey: true, bubbles: true }));
  });
}

describe("E-03 右栏富文本区", () => {
  it("选形状时不出现该区", () => {
    mount("s2");
    expect(richSection()).toBeNull();
  });

  it("选文字元素时出现该区，六个预置按钮齐全", () => {
    mount("t1");
    const section = richSection();
    expect(section).not.toBeNull();
    expect(section?.querySelectorAll('[data-role="text-preset"]').length).toBe(6);
  });

  it("点「标题」：字号 72、字重 700；撤销一步回到 48 / 400", () => {
    mount("t1");
    expect(textNode().style.fontSize).toBe("48px");
    click('[data-role="text-preset"][data-preset="title"]');
    expect(textNode().style.fontSize).toBe("72px");
    expect(textNode().style.fontWeight).toBe("700");
    undo();
    expect(textNode().style.fontSize).toBe("48px");
    expect(textNode().style.fontWeight).toBe("400");
  });

  it("点 B：整段拆成分段，文字不变；再点一次字重回落", () => {
    mount("t1");
    expect(textNode().querySelectorAll('[data-role="element-text-run"]').length).toBe(0);
    click('[data-role="text-run-bold"]');
    const runs = textNode().querySelectorAll('[data-role="element-text-run"]');
    expect(runs.length).toBe(1);
    expect(runs[0]?.textContent).toBe("第一幕：标题");
    expect((runs[0] as HTMLElement).style.fontWeight).toBe("700");
    // 再点一次：bold 键被删掉，分段还在但没有字重覆盖
    click('[data-role="text-run-bold"]');
    const after = textNode().querySelector('[data-role="element-text-run"]') as HTMLElement;
    expect(after.style.fontWeight).toBe("");
    expect(after.textContent).toBe("第一幕：标题");
  });

  it("改第 1 段文字并失焦：画布整段跟着变", () => {
    mount("t1");
    click('[data-role="text-run-bold"]');
    const input = container.querySelector<HTMLInputElement>('[data-role="text-run-text"]');
    if (input === null) throw new Error("缺分段输入框");
    act(() => {
      // 受控 input：绕过 React 的 value setter 直接改 DOM 属性，React 才认这次输入
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(input, "改过的标题");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => {
      input.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    });
    expect(textNode().textContent).toBe("改过的标题");
  });

  it("加一段：变成两段，拼接等于画布文字", () => {
    mount("t1");
    click('[data-role="text-run-bold"]');
    click('[data-role="text-run-add"]');
    const runs = textNode().querySelectorAll('[data-role="element-text-run"]');
    expect(runs.length).toBe(2);
    expect(`${runs[0]?.textContent ?? ""}${runs[1]?.textContent ?? ""}`).toBe("第一幕：标题新段落");
  });

  it("清除分段：回到整段一种样式，文字不变", () => {
    mount("t1");
    click('[data-role="text-run-bold"]');
    expect(textNode().querySelectorAll('[data-role="element-text-run"]').length).toBe(1);
    click('[data-role="text-runs-clear"]');
    expect(textNode().querySelectorAll('[data-role="element-text-run"]').length).toBe(0);
    expect(textNode().textContent).toBe("第一幕：标题");
  });
});
