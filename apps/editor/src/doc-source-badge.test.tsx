/**
 * T44-b 文档来源提示条的渲染用例（jsdom）。
 *
 * 只钉两件事：标题/指引真的渲染出来；离线态走的是「离线」那句而不是「超时」。
 * 视觉观感（浮标尺寸、遮挡）在 jsdom 里没有几何信息，归真机看。
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { DocSourceBadge } from "./App.tsx";
import type { DocSource, DocSourceReason } from "./doc-source.ts";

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
  Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
});

function renderBadge(source: DocSource, reason: DocSourceReason): void {
  const mounted = root;
  act(() => {
    mounted?.render(createElement(DocSourceBadge, { source, reason }));
  });
}

function textOf(role: string): string {
  return container.querySelector(`[data-role="${role}"]`)?.textContent ?? "";
}

describe("DocSourceBadge", () => {
  it("fixture / none 渲染标题、指引与原始 code 行", () => {
    renderBadge("fixture", "none");
    const badge = container.querySelector('[data-role="doc-source"]');
    expect(badge?.getAttribute("data-tone")).toBe("warn");
    expect(badge?.getAttribute("data-source")).toBe("fixture");
    expect(badge?.getAttribute("data-reason")).toBe("none");
    expect(textOf("doc-source-title")).toContain("示例文档");
    expect(textOf("doc-source-detail")).toContain("本地");
    expect(textOf("doc-source-code")).toBe("doc-source=fixture reason=none");
  });

  it("get-doc-failed 且设备离线时，说的是离线而不是超时", () => {
    Object.defineProperty(navigator, "onLine", { value: false, configurable: true });
    renderBadge("fixture", "get-doc-failed");
    expect(textOf("doc-source-detail")).toContain("离线");
    expect(textOf("doc-source-detail")).not.toContain("超时");
  });
});
