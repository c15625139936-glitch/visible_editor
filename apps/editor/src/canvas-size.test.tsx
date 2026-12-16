/**
 * TML-11a：画布尺寸只读展示的用例。
 *
 * 分两半：
 * - 纯函数（尺寸文案 / 画幅比）—— 边界靠它守，不必起 React；
 * - 顶栏（jsdom）—— 只验两件自动化验得了的事：**展示的是 doc 里的真尺寸**、
 *   **理由点得开也收得回**。真在浏览器里"有没有挡住别的东西"归 e2e。
 *
 * 明确不测 hover 触发：`title` 的浮层由系统绘制、jsdom 里根本不存在；
 * 写一个"设置 title 就有提示"的用例，只会得到永远为绿的假证据。
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import type { Doc } from "@repo/schema";
import { EditorProvider } from "./app-provider.tsx";
import { TopBar } from "./TopBar.tsx";
import { CANVAS_LOCK_REASON, canvasAspectLabel, canvasSizeLabel } from "./canvas-info.ts";
import { INITIAL_DOC } from "./fixture.ts";

let container: HTMLDivElement;
let root: Root | null = null;

function mount(doc: Doc): void {
  root = createRoot(container);
  act(() => {
    root?.render(
      <EditorProvider initialDoc={doc}>
        <TopBar />
      </EditorProvider>,
    );
  });
}

function byRole(role: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-role="${role}"]`);
}

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container.remove();
});

describe("画布尺寸文案", () => {
  it("640×360 读作 16:9，竖版作品读作 9:16", () => {
    expect(canvasSizeLabel({ width: 640, height: 360 })).toBe("画布 640 × 360");
    expect(canvasAspectLabel({ width: 640, height: 360 })).toBe("16:9");
    expect(canvasAspectLabel({ width: 360, height: 640 })).toBe("9:16");
  });

  it("质数尺寸不硬凑常见比例，非法尺寸不硬造数字", () => {
    expect(canvasAspectLabel({ width: 641, height: 360 })).toBe("641:360");
    expect(canvasSizeLabel({ width: 0, height: 360 })).toBe("画布 尺寸未定");
    expect(canvasAspectLabel({ width: 640.5, height: 360 })).toBe("");
  });

  it("理由文案说出了三件事：为什么锁定、界面口径、缺口在哪", () => {
    expect(CANVAS_LOCK_REASON).toContain("0–1 相对值");
    expect(CANVAS_LOCK_REASON).toContain("不开放改写");
    expect(CANVAS_LOCK_REASON).toContain("canvas.set");
  });
});

describe("顶栏画布区（jsdom）", () => {
  it("显示 doc 里的真尺寸，不是写死的常量", () => {
    mount(INITIAL_DOC);
    const chip = byRole("canvas-size");
    expect(chip).not.toBeNull();
    expect(chip?.textContent).toContain(`画布 ${String(INITIAL_DOC.canvas.width)} × ${String(INITIAL_DOC.canvas.height)}`);
    // 没有可编辑控件：给了输入框就等于承诺"能改"
    expect(document.querySelector('[data-role="canvas-size-input"]')).toBeNull();
    expect(document.querySelector('input[type="number"]')).toBeNull();
  });

  it("点一下展开理由，再点收起；默认收起", () => {
    mount(INITIAL_DOC);
    expect(byRole("canvas-lock-note")).toBeNull();
    expect(byRole("canvas-size")?.getAttribute("aria-expanded")).toBe("false");

    act(() => {
      byRole("canvas-size")?.click();
    });
    expect(byRole("canvas-lock-note")?.textContent).toBe(CANVAS_LOCK_REASON);
    expect(byRole("canvas-size")?.getAttribute("aria-expanded")).toBe("true");

    act(() => {
      byRole("canvas-size")?.click();
    });
    expect(byRole("canvas-lock-note")).toBeNull();
  });
});
