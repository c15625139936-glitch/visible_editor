/**
 * 「导出静帧」按钮接线（`P-06`，jsdom）。
 *
 * 与「导出视频」同一套思路：按钮只负责把人送到播放页并带上 `&still=1`，
 * 真正拍图与下载发生在播放页（`renderStillBlob` + `saveBlob`）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { App } from "./App.tsx";

let container: HTMLDivElement;
let root: Root | null = null;
let openSpy: ReturnType<typeof vi.fn>;

beforeEach(() => {
  openSpy = vi.fn(() => null);
  vi.spyOn(window, "open").mockImplementation(openSpy as unknown as typeof window.open);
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
  vi.restoreAllMocks();
});

function clickStill(): HTMLElement {
  // 同上：静帧也在「导出 ▾」菜单里
  const opener = document.querySelector<HTMLElement>('[data-role="editor-export-more"]');
  if (opener === null) throw new Error("顶栏没有「导出 ▾」入口");
  act(() => {
    opener.click();
  });
  const button = document.querySelector<HTMLElement>('[data-role="editor-export-still"]');
  if (button === null) throw new Error("导出菜单里没有「导出静帧」");
  act(() => {
    button.click();
  });
  return button;
}

describe("P-06 导出静帧入口", () => {
  it("按钮常驻顶栏，文案是「导出静帧」", () => {
    expect(clickStill().textContent).toBe("导出静帧");
  });

  it("没有活令牌：新标签页开本地快照链接，带 still=1（不是 export=1）", () => {
    clickStill();
    expect(openSpy).toHaveBeenCalledTimes(1);
    const [url, target] = openSpy.mock.calls[0] as [string, string];
    expect(target).toBe("_blank");
    expect(url.startsWith("http://localhost:5174/?doc=")).toBe(true);
    expect(url.endsWith("&still=1")).toBe(true);
    expect(url.includes("export=")).toBe(false);
  });

  it("弹窗被拦：说明里给出可以自己加的参数是 &still=1", () => {
    clickStill();
    const note = document.querySelector('[data-role="still-note"]');
    expect(note?.textContent).toContain("浏览器拦了新标签页");
    expect(note?.textContent).toContain("&still=1");
  });
});
