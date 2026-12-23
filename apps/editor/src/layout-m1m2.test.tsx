/**
 * M1 顶栏三段化 + M2 右栏 tab 化的判据（jsdom）。
 *
 * 这一刀改的是**信息架构**，所以判据不能是"看起来顺眼"，得钉住三条硬事实：
 *
 * ① 顶栏分成左/中/右三段，且导出四项**默认不在 DOM 里**（收进菜单 = 顶栏不再被
 *    五个导出/导入按钮吃掉半条）。这条同时是"截图里按钮竖排"的回归守卫。
 * ② 每个顶栏按钮都带 `white-space: nowrap` + `flex-shrink: 0`——宽度不够时整颗被裁，
 *    而不是被压成一两个字宽、文字竖着排。
 * ③ 右栏是 tab：默认「画面」，动画那几组在被切过去之前 `display: none`。
 *    这里同时钉住"隐藏但仍挂载"——正因为挂载着，既有 500+ 条 jsdom 用例一条都不用改。
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { safeParseDoc } from "@repo/schema";
import type { Doc } from "@repo/schema";
import { App } from "./App.tsx";
import { EditorProvider } from "./app-provider.tsx";
import { InspectorPanel } from "./InspectorPanel.tsx";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  window.localStorage.clear();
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
  const parsed = safeParseDoc({
    version: 1,
    id: "doc-m1m2",
    title: "M1M2",
    canvas: { width: 1280, height: 720, background: "#FFFFFF", fps: 30 },
    scenes: [
      {
        id: "s1",
        name: "S1",
        duration: 3000,
        background: "#FFFFFF",
        elements: [
          {
            id: "txt1",
            type: "text",
            name: "标题",
            text: "标题",
            transform: { x: 0.2, y: 0.3, width: 0.4, height: 0.12, rotation: 0 },
            timing: { start: 0, duration: 2000 },
            style: { fontSize: 32, align: "left" },
          },
          {
            id: "img1",
            type: "image",
            name: "图",
            src: "https://example.com/a.png",
            fit: "cover",
            transform: { x: 0.1, y: 0.7, width: 0.3, height: 0.2, rotation: 0 },
            timing: { start: 0, duration: 2000 },
          },
        ],
        audio: [],
        animations: [],
      },
    ],
  });
  if (!parsed.success) throw new Error("fixture 不合法：" + JSON.stringify(parsed.error.issues));
  return parsed.data;
}

/** 只挂右栏：这条链不需要画布，选中态由 initialSelectedId 直接给 */
function mountInspector(selectedId: string | null): void {
  act(() => {
    root?.render(
      createElement(EditorProvider, {
        initialDoc: makeDoc(),
        initialSelectedId: selectedId,
        children: createElement(InspectorPanel),
      }),
    );
  });
}

function tabIds(): string[] {
  return [...container.querySelectorAll<HTMLElement>('[data-role="inspector-tab"]')].map(
    (tab) => tab.dataset["tab"] ?? "",
  );
}

function clickTab(id: string): void {
  const tab = container.querySelector<HTMLElement>(`[data-role="inspector-tab"][data-tab="${id}"]`);
  if (tab === null) throw new Error(`没有 tab：${id}`);
  act(() => {
    tab.click();
  });
}

function panelDisplays(id: string): string[] {
  return [...container.querySelectorAll<HTMLElement>(`[data-role="inspector-tab-panel"][data-tab="${id}"]`)].map(
    (panel) => panel.style.display,
  );
}

describe("M1 顶栏三段化", () => {
  it("顶栏分左/中/右三段，顺序固定", () => {
    act(() => {
      root?.render(createElement(App));
    });
    const left = document.querySelector('[data-role="topbar-left"]');
    const center = document.querySelector('[data-role="topbar-center"]');
    const right = document.querySelector('[data-role="topbar-right"]');
    expect(left).not.toBeNull();
    expect(center).not.toBeNull();
    expect(right).not.toBeNull();
    // DOCUMENT_POSITION_FOLLOWING = 4：left 之后是 center，center 之后是 right
    expect(left?.compareDocumentPosition(center as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(center?.compareDocumentPosition(right as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("导出四项默认不在 DOM 里：顶栏只有一个「导出 ▾」入口", () => {
    act(() => {
      root?.render(createElement(App));
    });
    const opener = document.querySelector<HTMLElement>('[data-role="editor-export-more"]');
    expect(opener?.textContent).toBe("导出 ▾");
    for (const role of [
      "editor-export-video",
      "editor-export-still",
      "editor-export-project",
      "editor-export-bundle",
    ]) {
      expect(document.querySelector(`[data-role="${role}"]`)).toBeNull();
    }
    // 菜单也还没渲染
    expect(document.querySelector('[data-role="editor-export-menu"]')).toBeNull();
  });

  it("顶栏按钮一律 nowrap + 不压缩（竖排字的回归守卫）", () => {
    act(() => {
      root?.render(createElement(App));
    });
    const roles = [
      "new-doc",
      "canvas-size",
      "editor-topbar-share",
      "editor-export-more",
      "editor-import-project",
    ];
    for (const role of roles) {
      const button = document.querySelector<HTMLElement>(`[data-role="${role}"]`);
      expect(button, role).not.toBeNull();
      expect(button?.style.whiteSpace, role).toBe("nowrap");
      expect(button?.style.flexShrink, role).toBe("0");
    }
  });

  it("骨架比例：左 200 / 右 320 / 底 240", () => {
    act(() => {
      root?.render(createElement(App));
    });
    const shell = document.querySelector<HTMLElement>('[data-role="editor-shell"]');
    expect(shell?.style.gridTemplateColumns).toBe("200px minmax(0, 1fr) 320px");
    expect(shell?.style.gridTemplateRows).toBe("48px minmax(0, 1fr) 240px");
  });
});

describe("M2 右栏 tab 化", () => {
  it("正文元素：三个 tab（画面/动画/文字），默认画面", () => {
    mountInspector("txt1");
    expect(tabIds()).toEqual(["visual", "animation", "text"]);
    expect(
      container.querySelector('[data-role="inspector-tab"][data-tab="visual"]')?.getAttribute("data-active"),
    ).toBe("true");
    // 同一 tab 可以有几块面板（画面 = 隐藏元素 / 对齐+动作 / 属性；动画 = 关键帧 + 三组预设），
    // 所以判据是"这一档的每块都同态"，不是"只有一块"
    expect(panelDisplays("animation").every((display) => display === "none")).toBe(true);
    expect(panelDisplays("visual").length).toBeGreaterThanOrEqual(2);
    expect(panelDisplays("visual").every((display) => display === "contents")).toBe(true);
  });

  it("默认画面下动画组确实被藏起来；点「动画」后反过来", () => {
    mountInspector("txt1");
    // 入场/退场/强调三组都在 animation 容器里（隐藏但已挂载，所以还查得到）
    expect(container.querySelector('[data-role="entrance-animation"]')).not.toBeNull();
    expect(panelDisplays("animation").every((display) => display === "none")).toBe(true);

    clickTab("animation");
    expect(panelDisplays("animation").every((display) => display === "contents")).toBe(true);
    expect(panelDisplays("visual").every((display) => display === "none")).toBe(true);
    expect(
      container.querySelector('[data-role="inspector-tab"][data-tab="animation"]')?.getAttribute("data-active"),
    ).toBe("true");
  });

  it("图片元素没有「文字」tab：没有字可改就别给一个空面板", () => {
    mountInspector("img1");
    expect(tabIds()).toEqual(["visual", "animation"]);
  });

  it("没选中元素时只剩「画面」：关键帧/音频编辑器本来就不在", () => {
    mountInspector(null);
    expect(tabIds()).toEqual(["visual"]);
    expect(panelDisplays("visual").length).toBeGreaterThan(0);
    // 动画容器照旧挂在 DOM 里（内容可能是空的），但这一档没有 tab 可点，所以它永远是隐藏态
    expect(panelDisplays("animation").every((display) => display === "none")).toBe(true);
  });

  it("切 tab 不动选中：画面里的位置字段仍在 DOM 里（隐藏不等于卸载）", () => {
    mountInspector("txt1");
    clickTab("animation");
    // 位置滑块属于「画面」组，此刻 display 为 none，但节点还在——这就是既有用例不用改的原因
    expect(document.querySelector('[data-role="inspector-tab-panel"][data-tab="visual"]')).not.toBeNull();
  });

  it("中段标题可压缩（否则主题/网格/吸附会被挤出可视区）", () => {
    act(() => {
      root?.render(createElement(App));
    });
    const title = document.querySelector<HTMLElement>('[data-role="editor-topbar-title"]');
    // 标题必须让位：minWidth 0 + 上限宽度 + 省略号，三条缺一条它就会把后面控件挤没
    expect(Number.parseFloat(title?.style.minWidth ?? "1")).toBe(0);
    expect(title?.style.maxWidth).not.toBe("");
    expect(title?.style.textOverflow).toBe("ellipsis");
    // 主题下拉落在中段里（不是被挤到别的段）
    const center = document.querySelector('[data-role="topbar-center"]');
    expect(center?.querySelector('[data-role="theme-select"]')).not.toBeNull();
  });
});
