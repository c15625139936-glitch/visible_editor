/**
 * M3 时间轴工具条（jsdom）。
 *
 * 钉四件事：
 * ① 三颗按钮**常驻**——无选中时删除/复制置灰而不是消失（"没有这个功能" ≠ "现在不能用"）；
 * ② 选中后复制真的多出一条元素，且副本被选中（下一步一定是挪位置）；
 * ③ 缩放滑杆改了值，标签跟着报「1 秒 = Npx」；
 * ④ 缩放真的落到 Timeline 上（块宽度按倍率变），不是只改了个数字。
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { DEFAULT_PX_PER_MS } from "@repo/editor-ui";
import { EditorProvider, useEditor } from "./app-provider.tsx";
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

/**
 * 元素块的选中入口只有框选（点块是「选场景」），所以这里走真的框选路径：
 * 从内容区左上角拖到右下角，圈中所有元素块。jsdom 没有 pointer capture，先补上。
 */
function stubPointerCapture(): void {
  const proto = Element.prototype as unknown as {
    setPointerCapture?: (id: number) => void;
    releasePointerCapture?: (id: number) => void;
    hasPointerCapture?: (id: number) => boolean;
  };
  proto.setPointerCapture = () => undefined;
  proto.releasePointerCapture = () => undefined;
  proto.hasPointerCapture = () => false;
}

function pointer(node: HTMLElement, type: string, x: number, y: number): void {
  node.dispatchEvent(
    new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y }),
  );
}

/** 框选：内容区左上角拖到右下角，圈中全部元素块，返回圈中的段数 */
function selectAllElements(): number {
  const content = node("timeline-content");
  if (content === null) throw new Error("没有时间轴内容区");
  // 三段必须各自一次 act：pointermove 要读到 pointerdown 落下的 marquee 状态
  act(() => {
    pointer(content, "pointerdown", 0, 0);
  });
  act(() => {
    pointer(content, "pointermove", 8000, 8000);
  });
  act(() => {
    pointer(content, "pointerup", 8000, 8000);
  });
  return firstSceneElements().length;
}

beforeEach(() => {
  stubPointerCapture();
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

function mount(): void {
  act(() => {
    root = createRoot(container);
    root.render(
      createElement(EditorProvider, {
        initialDoc: INITIAL_DOC,
        children: [createElement(TimelineBar, { key: "bar" }), createElement(Probe, { key: "probe" })],
      }),
    );
  });
}

function node(role: string): HTMLElement | null {
  return container.querySelector<HTMLElement>(`[data-role="${role}"]`);
}

/** 受控 input 必须走原生 setter，否则 React 的 value tracker 认为「值没变」不触发 onChange */
function setRangeValue(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  act(() => {
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function firstSceneElements(): readonly { id: string }[] {
  const doc = latest?.doc ?? INITIAL_DOC;
  return doc.scenes[0]?.elements ?? [];
}

describe("M3 时间轴工具条", () => {
  it("三颗常驻：无选中时删除/复制在 DOM 里但 disabled", () => {
    mount();
    expect(node("scene-split")).not.toBeNull();
    const del = node("timeline-delete-selected") as HTMLButtonElement | null;
    const dup = node("timeline-duplicate-selected") as HTMLButtonElement | null;
    expect(del).not.toBeNull();
    expect(dup).not.toBeNull();
    expect(del?.disabled).toBe(true);
    expect(dup?.disabled).toBe(true);
    expect(node("scene-split")?.textContent).toBe("分割");
  });

  it("框选后两颗启用，文案报段数", () => {
    mount();
    const total = selectAllElements();
    const del = node("timeline-delete-selected") as HTMLButtonElement | null;
    expect(del?.disabled).toBe(false);
    expect(del?.textContent).toBe(`删除 ${String(total)}`);
    expect((node("timeline-duplicate-selected") as HTMLButtonElement | null)?.disabled).toBe(false);
  });

  it("复制：整批多出一批、id 带 copy、副本接管选中", () => {
    mount();
    const before = selectAllElements();
    expect(before).toBeGreaterThan(0);
    act(() => {
      node("timeline-duplicate-selected")?.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true }),
      );
    });
    const after = firstSceneElements();
    expect(after.length).toBe(before * 2);
    const copies = after.filter((element) => /-copy-/.test(element.id));
    expect(copies.length).toBe(before);
    // 副本接管选中：删除按钮报的就是这一批
    expect((node("timeline-delete-selected") as HTMLButtonElement | null)?.textContent).toBe(
      `删除 ${String(before)}`,
    );
  });

  it("缩放滑杆：默认值就是 Timeline 的缺省倍率", () => {
    mount();
    const range = node("timeline-zoom") as HTMLInputElement | null;
    expect(range?.value).toBe(String(DEFAULT_PX_PER_MS));
    expect(node("timeline-zoom-value")?.textContent).toBe("1 秒 = 80px");
  });

  it("缩放滑杆：拉大后标签与块宽度同向变化", () => {
    mount();
    const blockBefore = container.querySelector<HTMLElement>('[data-role="timeline-block"][data-kind="element"]');
    const widthBefore = Number.parseFloat(blockBefore?.style.width ?? "NaN");
    setRangeValue(node("timeline-zoom") as HTMLInputElement, "0.16");
    expect(node("timeline-zoom-value")?.textContent).toBe("1 秒 = 160px");
    const widthAfter = Number.parseFloat(
      container.querySelector<HTMLElement>('[data-role="timeline-block"][data-kind="element"]')?.style.width ?? "NaN",
    );
    expect(Number.isNaN(widthBefore)).toBe(false);
    expect(widthAfter).toBeGreaterThan(widthBefore);
  });
});
