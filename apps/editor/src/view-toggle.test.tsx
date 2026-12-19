/**
 * T48c 顶栏两个开关的渲染用例（jsdom）。
 *
 * 只钉三件事：
 * 1. 宿主没给 `onToggle*` 时**不画**开关（点不动的开关比不画更糟）；
 * 2. 给了就画，且勾选态跟着 props 走；
 * 3. 点一下真的回调（不是只画了个 checkbox）。
 * 网格线本身、吸附效果在真机上看，jsdom 里没有几何。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { EditorProvider } from "./app-provider.tsx";
import { INITIAL_DOC } from "./fixture.ts";
import { TopBar } from "./TopBar.tsx";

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

interface ToggleProps {
  readonly showGrid?: boolean;
  readonly snapEnabled?: boolean;
  readonly onToggleGrid?: () => void;
  readonly onToggleSnap?: () => void;
}

function renderBar(props: ToggleProps): void {
  const mounted = root;
  act(() => {
    // children 走属性而不是第三个参数：EditorProviderProps 里 children 是必填字段，
    // 三参数形式的 createElement 推断不出它（TS2769），这里显式拼成一个对象
    mounted?.render(
      createElement(EditorProvider, {
        initialDoc: INITIAL_DOC,
        children: createElement(TopBar, props),
      }),
    );
  });
}

function toggle(role: "editor-toggle-grid" | "editor-toggle-snap"): HTMLInputElement | null {
  return container.querySelector<HTMLInputElement>(`[data-role="${role}"]`);
}

describe("TopBar · T48c 网格 / 吸附开关", () => {
  it("宿主不给回调时，两个开关都不画", () => {
    renderBar({});
    expect(toggle("editor-toggle-grid")).toBeNull();
    expect(toggle("editor-toggle-snap")).toBeNull();
  });

  it("给了回调就画，勾选态跟着 props", () => {
    renderBar({ showGrid: true, snapEnabled: false, onToggleGrid: () => {}, onToggleSnap: () => {} });
    expect(toggle("editor-toggle-grid")?.checked).toBe(true);
    expect(toggle("editor-toggle-snap")?.checked).toBe(false);
  });

  it("点一下会回调（两个开关各自独立）", () => {
    const onToggleGrid = vi.fn();
    const onToggleSnap = vi.fn();
    renderBar({ showGrid: false, snapEnabled: true, onToggleGrid, onToggleSnap });

    const grid = toggle("editor-toggle-grid");
    const snap = toggle("editor-toggle-snap");
    expect(grid).not.toBeNull();
    expect(snap).not.toBeNull();

    act(() => {
      grid?.click();
    });
    expect(onToggleGrid).toHaveBeenCalledTimes(1);
    expect(onToggleSnap).not.toHaveBeenCalled();

    act(() => {
      snap?.click();
    });
    expect(onToggleSnap).toHaveBeenCalledTimes(1);
    expect(onToggleGrid).toHaveBeenCalledTimes(1);
  });

  it("只给一个回调时只画一个开关", () => {
    renderBar({ onToggleSnap: () => {} });
    expect(toggle("editor-toggle-grid")).toBeNull();
    expect(toggle("editor-toggle-snap")).not.toBeNull();
  });
});
