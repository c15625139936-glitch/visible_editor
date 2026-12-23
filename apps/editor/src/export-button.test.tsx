/**
 * 「导出视频」按钮接线（`EXP-08`，jsdom）。
 *
 * 只验"点了会发生什么"：有没有在新标签页打开、URL 对不对、失败原因有没有落在界面上。
 * 真正的导出发生在播放页（`?export=1` 自动开导），不在这个测试的射程内。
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

function clickExport(): HTMLElement {
  // M1 起导出动作收进顶栏「导出 ▾」菜单：入口换了位置，动作本身没变。
  // 这条链路照样要验——所以先开菜单，再点菜单项。
  const opener = document.querySelector<HTMLElement>('[data-role="editor-export-more"]');
  if (opener === null) throw new Error("顶栏没有「导出 ▾」入口");
  act(() => {
    opener.click();
  });
  const button = document.querySelector<HTMLElement>('[data-role="editor-export-video"]');
  if (button === null) throw new Error("导出菜单里没有「导出视频」");
  act(() => {
    button.click();
  });
  return button;
}

describe("EXP-08 导出视频入口", () => {
  it("按钮常驻顶栏，文案是「导出视频」", () => {
    expect(clickExport().textContent).toBe("导出视频");
  });

  it("没有活令牌：新标签页开本地快照链接，带 export=1", () => {
    clickExport();
    expect(openSpy).toHaveBeenCalledTimes(1);
    const [url, target] = openSpy.mock.calls[0] as [string, string];
    expect(target).toBe("_blank");
    expect(url.startsWith("http://localhost:5174/?doc=")).toBe(true);
    expect(url.endsWith("&export=1")).toBe(true);
  });

  it("弹窗被拦（open 返回 null）要说清楚，而不是假装成功了", () => {
    clickExport();
    const note = document.querySelector('[data-role="export-note"]');
    expect(note?.textContent).toContain("浏览器拦了新标签页");
  });
});
