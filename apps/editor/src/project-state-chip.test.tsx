/**
 * T47 顶栏「未连接项目」入口的渲染用例（jsdom）。
 *
 * 只钉三件事：连上项目时**不出现**；没连上时出现且字对；点开能看见"为什么"和"怎么修"。
 * 面板的绝对定位在 jsdom 里没有几何，视觉归真机看。
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { ProjectStateChip } from "./project-state-chip.tsx";
import { projectStateOf } from "./project-state.ts";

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

function renderChip(kindInput: Parameters<typeof projectStateOf>[0]): void {
  const mounted = root;
  act(() => {
    mounted?.render(createElement(ProjectStateChip, { state: projectStateOf(kindInput) }));
  });
}

function query(role: string): HTMLElement | null {
  return container.querySelector(`[data-role="${role}"]`);
}

function click(): void {
  const button = query("project-state-open");
  act(() => {
    button?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

describe("ProjectStateChip", () => {
  it("已连接项目时什么都不渲染", () => {
    renderChip({ source: "data", reason: "none", hasProjectParam: true });
    expect(query("project-state-open")).toBeNull();
    expect(container.textContent).toBe("");
  });

  it("没有 ?project= 时出现「未连接项目」，带机器可读的 state", () => {
    renderChip({ source: "fixture", reason: "get-doc-failed", hasProjectParam: false });
    const button = query("project-state-open");
    expect(button).not.toBeNull();
    expect(button?.textContent).toBe("未连接项目");
    expect(button?.getAttribute("data-state")).toBe("no-project-param");
    expect(button?.getAttribute("aria-expanded")).toBe("false");
  });

  it("点开后说清为什么与怎么修，并保留原始 code 行", () => {
    renderChip({ source: "fixture", reason: "get-doc-failed", hasProjectParam: false });
    expect(query("project-state-panel")).toBeNull();
    click();
    expect(query("project-state-open")?.getAttribute("aria-expanded")).toBe("true");
    const panel = query("project-state-panel");
    expect(panel).not.toBeNull();
    expect(panel?.getAttribute("data-state")).toBe("no-project-param");
    expect(panel?.querySelector('[data-role="project-state-detail"]')?.textContent).toContain("?project=");
    expect(panel?.querySelector('[data-role="project-state-fix"]')?.textContent).toContain("?project=");
    expect(panel?.querySelector('[data-role="project-state-code"]')?.textContent).toBe(
      "doc-source=fixture reason=get-doc-failed",
    );
  });

  it("再点一次收起", () => {
    renderChip({ source: "fixture", reason: "no-env", hasProjectParam: true });
    click();
    expect(query("project-state-panel")).not.toBeNull();
    click();
    expect(query("project-state-panel")).toBeNull();
    expect(query("project-state-open")?.getAttribute("aria-expanded")).toBe("false");
  });

  it("分享链接文档也走这个入口，但说的是只读快照", () => {
    renderChip({ source: "url", reason: "none", hasProjectParam: false });
    const button = query("project-state-open");
    expect(button?.getAttribute("data-state")).toBe("local-doc");
    click();
    expect(query("project-state-panel")?.textContent).toContain("只读快照");
  });
});
