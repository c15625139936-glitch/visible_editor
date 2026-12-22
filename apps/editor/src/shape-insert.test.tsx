/**
 * E-06 形状插入的整链路用例（jsdom）。
 *
 * 钉三件事：
 * 1. 未选中元素时的右栏能新建矩形 / 椭圆 / 直线，doc 里真的多了一个形状；
 * 2. 新元素立刻被选中（用户下一步一定是调填充、调位置，不该再点一次）；
 * 3. 画布上出现对应 DOM，且默认是纯色填充（`fillMode: solid`）。
 *
 * 与 schema / renderer 单测的分工：那两层各自断言渐变解析与 CSS 输出；
 * 这里只证明编辑器把「新建形状」接到了文档与画布上。
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { safeParseDoc } from "@repo/schema";
import type { Doc, ShapeElement } from "@repo/schema";
import { EditorProvider, useEditor } from "./app-provider.tsx";
import { CanvasArea } from "./CanvasArea.tsx";
import { InspectorPanel } from "./InspectorPanel.tsx";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root | null = null;
let docRef: Doc | null = null;
let selectedRef: string | null = null;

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

/** 只有一块文本的最小文档：用来验"新建形状不改动已有元素" */
function makeDoc(): Doc {
  const raw = {
    version: 1,
    id: "doc-e06",
    title: "E06 形状",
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
            text: "原有文本",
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

function Probe(): null {
  const { doc, selectedElementId } = useEditor();
  docRef = doc;
  selectedRef = selectedElementId;
  return null;
}

function mount(doc: Doc): void {
  docRef = null;
  selectedRef = null;
  act(() => {
    root?.render(
      createElement(EditorProvider, {
        initialDoc: doc,
        children: createElement(
          "div",
          null,
          createElement(Probe),
          createElement(CanvasArea),
          createElement(InspectorPanel),
        ),
      }),
    );
  });
}

function click(role: string): void {
  const target = container.querySelector<HTMLButtonElement>(`[data-role="${role}"]`);
  if (target === null) throw new Error(`找不到按钮：${role}`);
  act(() => {
    target.click();
  });
}

function shapes(): ShapeElement[] {
  const scene = docRef?.scenes[0];
  return (scene?.elements ?? []).filter((element): element is ShapeElement => element.type === "shape");
}

describe("新建形状（E-06）", () => {
  it("未选中元素时三个按钮都在", () => {
    mount(makeDoc());
    expect(container.textContent).toContain("未选中元素");
    for (const kind of ["rect", "ellipse", "line"]) {
      expect(
        container.querySelector(`[data-role="element-add-shape-${kind}"]`),
        `缺按钮：${kind}`,
      ).not.toBeNull();
    }
  });

  it("点「矩形」→ 文档里多一个矩形，且立刻被选中", () => {
    mount(makeDoc());
    click("element-add-shape-rect");

    const added = shapes();
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({
      shape: "rect",
      name: "矩形",
      fillMode: "solid",
      fill: "#3B82F6",
      locked: false,
      timing: { start: 0, duration: 3000 },
    });
    // 原有文本还在，新建不是替换
    expect(docRef?.scenes[0]?.elements).toHaveLength(2);
    expect(selectedRef).toBe(added[0]?.id);
    // 画布上真的有这块元素
    expect(container.querySelector('[data-role="element-shape-rect"]')).not.toBeNull();
  });

  it("三种形状各自的 kind 与名字对得上（新建后元素被选中，所以要重新挂载再加下一个）", () => {
    for (const [kind, name] of [
      ["rect", "矩形"],
      ["ellipse", "椭圆"],
      ["line", "直线"],
    ] as const) {
      mount(makeDoc());
      click(`element-add-shape-${String(kind)}`);
      const added = shapes();
      expect(added, `${String(kind)} 没加进去`).toHaveLength(1);
      expect(added[0]?.shape).toBe(kind);
      expect(added[0]?.name).toBe(name);
      // 新元素在最上层：原有文本是 zIndex 0
      expect(added[0]?.zIndex).toBe(1);
    }
  });

  it("新建的形状是纯色填充：画布上出现背景色，而不是渐变", () => {
    mount(makeDoc());
    click("element-add-shape-rect");
    const node = container.querySelector<HTMLElement>('[data-role="element-shape-rect"]');
    expect(node).not.toBeNull();
    if (node === null) return;
    expect(node.style.backgroundImage).toBe("");
    // jsdom 会把 #3B82F6 归一成 rgb()
    expect(node.style.backgroundColor).toBe("rgb(59, 130, 246)");
  });
});
