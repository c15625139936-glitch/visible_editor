/**
 * T52 框内裁剪的整链路用例（jsdom）。
 *
 * 钉五件事：
 * 1. 只有声明了 `croppable` 的元素才有「裁剪」按钮（文字元素没有）；
 * 2. 点「裁剪」→ 画布上出现裁剪浮层，按钮变「退出裁剪」，再点能退出且不改文档；
 * 3. 在浮层里拖一块 → 点「应用裁剪」→ doc.crop 落库、浮层关闭；
 * 4. 已有 crop 时再拖一刀 = 复合（第二次裁剪是在第一次的窗口里取子区）；
 * 5. 「重置」把 crop 字段删掉（不存 `{0,0,1,1}` 这种"没裁的裁剪"）。
 *
 * 拖拽是合成 PointerEvent：jsdom 没有 `setPointerCapture`，这里补桩；
 * `getBoundingClientRect` 也返回全 0，必须在浮层上打桩成 200×100，
 * 否则归一化除零、一个点都算不出来。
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
  const raw = {
    version: 1,
    id: "doc-t52",
    title: "T52 裁剪",
    canvas: { width: 1920, height: 1080, background: "#FFFFFF", fps: 30 },
    scenes: [
      {
        id: "s1",
        name: "S1",
        duration: 3000,
        background: "#FFFFFF",
        elements: [
          {
            id: "img1",
            type: "image",
            name: "图",
            src: "https://example.com/a.png",
            fit: "cover",
            transform: { x: 0.1, y: 0.1, width: 0.5, height: 0.5, rotation: 0 },
            timing: { start: 0, duration: 3000 },
          },
          {
            id: "txt1",
            type: "text",
            name: "字",
            text: "没有裁剪",
            transform: { x: 0.1, y: 0.7, width: 0.3, height: 0.1, rotation: 0 },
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

function DocProbe(): null {
  const { doc } = useEditor();
  docRef = doc;
  return null;
}

function mount(doc: Doc, selectedId: string): void {
  docRef = null;
  act(() => {
    root?.render(
      createElement(EditorProvider, {
        initialDoc: doc,
        initialSelectedId: selectedId,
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

function cropOf(): unknown {
  const element = docRef?.scenes[0]?.elements.find((item) => item.id === "img1");
  return element !== undefined && "crop" in element ? element.crop : undefined;
}

/** 浮层上的合成拖拽：起点与终点都用 0–1 的可见区坐标 */
function dragOnOverlay(from: { x: number; y: number }, to: { x: number; y: number }): void {
  const overlay = container.querySelector<HTMLDivElement>('[data-role="crop-overlay"]');
  if (overlay === null) throw new Error("裁剪浮层没出现");
  overlay.getBoundingClientRect = () =>
    ({ left: 0, top: 0, width: 200, height: 100, right: 200, bottom: 100, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
  // jsdom 没有指针捕获
  overlay.setPointerCapture = () => undefined;
  overlay.releasePointerCapture = () => undefined;
  overlay.hasPointerCapture = () => false;

  const fire = (type: string, point: { x: number; y: number }): void => {
    act(() => {
      overlay.dispatchEvent(
        new MouseEvent(type, {
          bubbles: true,
          cancelable: true,
          clientX: point.x * 200,
          clientY: point.y * 100,
        }),
      );
    });
  };
  fire("pointerdown", from);
  fire("pointermove", to);
  fire("pointerup", to);
}

describe("T52 框内裁剪", () => {
  it("图片元素有「裁剪」按钮", () => {
    mount(makeDoc(), "img1");
    expect(button("element-crop")?.textContent).toBe("裁剪");
  });

  it("文字元素没有「裁剪」按钮（croppable 是 spec 的能力位，不是按类型写死）", () => {
    mount(makeDoc(), "txt1");
    expect(button("element-crop")).toBeNull();
  });

  it("点「裁剪」进裁剪态，再点「退出裁剪」退出且不改文档", () => {
    mount(makeDoc(), "img1");
    expect(container.querySelector('[data-role="crop-overlay"]')).toBeNull();

    click("element-crop");
    expect(container.querySelector('[data-role="crop-overlay"]')).not.toBeNull();
    expect(button("element-crop")?.textContent).toBe("退出裁剪");

    click("element-crop");
    expect(container.querySelector('[data-role="crop-overlay"]')).toBeNull();
    expect(cropOf()).toBeUndefined();
  });

  it("拖一块 + 应用：crop 落库，浮层退出", () => {
    mount(makeDoc(), "img1");
    click("element-crop");
    dragOnOverlay({ x: 0.25, y: 0.2 }, { x: 0.75, y: 0.6 });
    click("crop-apply");

    expect(cropOf()).toEqual({ x: 0.25, y: 0.2, width: 0.5, height: 0.4 });
    expect(container.querySelector('[data-role="crop-overlay"]')).toBeNull();
    // 画布上真的换成裁切窗结构了
    expect(container.querySelector('[data-role="element-image-crop"]')).not.toBeNull();
  });

  it("取消不写文档", () => {
    mount(makeDoc(), "img1");
    click("element-crop");
    dragOnOverlay({ x: 0, y: 0 }, { x: 0.5, y: 0.5 });
    click("crop-cancel");

    expect(cropOf()).toBeUndefined();
    expect(container.querySelector('[data-role="crop-overlay"]')).toBeNull();
  });

  it("已裁过的图再裁一刀 = 复合（第二次是在第一次的窗口里取子区）", () => {
    const doc = makeDoc();
    const first = doc.scenes[0]?.elements.find((item) => item.id === "img1");
    if (first === undefined || first.type !== "image") throw new Error("fixture 不合格");
    const seeded = {
      ...doc,
      scenes: doc.scenes.map((scene) => ({
        ...scene,
        elements: scene.elements.map((element) =>
          element.id === "img1" ? { ...element, crop: { x: 0.2, y: 0.2, width: 0.5, height: 0.5 } } : element,
        ),
      })),
    };
    mount(seeded, "img1");

    click("element-crop");
    // 在可见区左上一半再裁一刀
    dragOnOverlay({ x: 0, y: 0 }, { x: 0.5, y: 0.5 });
    click("crop-apply");

    // 0.2 + 0×0.5 = 0.2；宽 0.5×0.5 = 0.25
    expect(cropOf()).toEqual({ x: 0.2, y: 0.2, width: 0.25, height: 0.25 });
  });

  it("重置把 crop 删掉，格式回到整图", () => {
    const doc = makeDoc();
    const seeded = {
      ...doc,
      scenes: doc.scenes.map((scene) => ({
        ...scene,
        elements: scene.elements.map((element) =>
          element.id === "img1" ? { ...element, crop: { x: 0.3, y: 0.3, width: 0.4, height: 0.4 } } : element,
        ),
      })),
    };
    mount(seeded, "img1");
    click("element-crop");
    click("crop-reset");

    expect(cropOf()).toBeUndefined();
    // 重置不等于退出：还在裁剪态，可以接着裁
    expect(container.querySelector('[data-role="crop-overlay"]')).not.toBeNull();
  });
});
