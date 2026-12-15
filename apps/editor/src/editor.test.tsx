/**
 * T30 五区组装的行为用例（jsdom）。
 *
 * 覆盖派发书能自动化的两条：A4（面板 → doc，落本体且不写 props）与 A2 右半（空态），
 * 外加拖动"一次写"与整树冒烟。A3（doc → 画布）与 A5（拖动计数）按派发书是**手动**——
 * jsdom 无布局，getBoundingClientRect 恒 0，硬写 hit-test 只会得到永远绿的假用例。
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { safeParseDoc } from "@repo/schema";
import type { Doc, Element, TextElement } from "@repo/schema";
import { EditorProvider, useEditor } from "./app-provider.tsx";
import { InspectorPanel } from "./InspectorPanel.tsx";
import { CommandErrorNotice } from "./App.tsx";
import { App } from "./App.tsx";
import { INITIAL_DOC } from "./fixture.ts";

let container: HTMLDivElement;
let root: Root | null = null;

/** Probe：把最新 context 顶出来给断言用（不是被测对象，只是取数管道） */
let latest: ReturnType<typeof useEditor>;
function Probe(): null {
  latest = useEditor();
  return null;
}

function findElement(doc: Doc, id: string): Element {
  const scene = doc.scenes[0];
  if (scene === undefined) throw new Error("fixture 无场景");
  const element = scene.elements.find((item) => item.id === id);
  if (element === undefined) throw new Error(`找不到元素 ${id}`);
  return element;
}

/** 受控 textarea 改值：走原生 value setter + input 事件，React 才会认到 onChange */
function typeInto(id: string, value: string): void {
  const el = document.getElementById(id);
  if (!(el instanceof HTMLTextAreaElement) && !(el instanceof HTMLInputElement)) {
    throw new Error(`控件 ${id} 不存在或不是可输入元素`);
  }
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  if (setter === undefined) throw new Error("value setter 缺失");
  act(() => {
    setter.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function findInScene(doc: Doc, sceneId: string, id: string): Element {
  const scene = doc.scenes.find((item) => item.id === sceneId);
  if (scene === undefined) throw new Error(`找不到场景 ${sceneId}`);
  const element = scene.elements.find((item) => item.id === id);
  if (element === undefined) throw new Error(`找不到元素 ${id}`);
  return element;
}

function mount(selectedId: string | null): void {
  root = createRoot(container);
  act(() => {
    root?.render(
      <EditorProvider initialDoc={INITIAL_DOC} initialSelectedId={selectedId}>
        <InspectorPanel />
        <Probe />,
      </EditorProvider>,
    );
  });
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

describe("EditorProvider 数据流（A4 / 裁定一）", () => {
  it("面板改文字 → doc 里落元素本体，不新增 props，文档仍合法", () => {
    mount("t1");
    typeInto("t1:text", "改后的标题");

    const element = findElement(latest.doc, "t1");
    expect((element as TextElement).text).toBe("改后的标题");
    // 裁定一：props 只由 T27 关键帧命令写。面板改值不得在元素上塞 props 键。
    expect("props" in element, "面板写入污染了 props 覆盖表").toBe(false);
    // 落本体后文档必须还能被 schema 收（strictObject 会拒任何多余键，含 props）
    expect(safeParseDoc(latest.doc).success, "写回后文档不再合法").toBe(true);
  });

  it("未选中 → 右栏给空态文案，不渲染半成品面板", () => {
    mount(null);
    expect(latest.selectedElement).toBeNull();
    expect(container.textContent).toContain("未选中元素");
    expect(container.querySelector('[data-role="ui-inspector"]')).toBeNull();
  });
});

describe("拖动一次写（裁定三 / A5 的自动化替身）", () => {
  it("patchFields 两条叶子合并成一次 doc 变更，未触及元素引用不变", () => {
    mount("t1");
    const before = latest.doc;
    const untouchedBefore = findElement(before, "s1");

    act(() => {
      latest.patchFields("t1", [
        ["transform.x", 0.5],
        ["transform.y", 0.6],
      ]);
    });

    const moved = findElement(latest.doc, "t1");
    expect(moved.transform.x).toBe(0.5);
    expect(moved.transform.y).toBe(0.6);
    expect("props" in moved).toBe(false);
    // 一次 patchFields = 一次 setDoc：doc 引用变了，但同场景另一元素引用不变（结构共享）
    expect(latest.doc).not.toBe(before);
    expect(findElement(latest.doc, "s1")).toBe(untouchedBefore);
  });
});

describe("整树装配冒烟", () => {
  it("App 渲染出五区外壳与画布交互层，不抛错", () => {
    root = createRoot(container);
    act(() => {
      root?.render(<App />);
    });
    expect(container.querySelector('[data-role="editor-shell"]')).not.toBeNull();
    expect(container.querySelector('[data-role="ui-viewport"]')).not.toBeNull();
    expect(container.querySelector('[data-role="ui-element-layer"]')).not.toBeNull();
    // T28-b 起底栏接真时间轴：区还在，区内换成 Timeline 的三条轨道
    expect(container.querySelector('[data-role="editor-timelinebar"]')).not.toBeNull();
    expect(container.querySelector('[data-role="timeline"]')).not.toBeNull();
    // fixture 两场景各 5000ms：L1 两块 + 选中场景（scene-1）的两元素一音频 = 5 块
    expect(container.querySelectorAll('[data-role="timeline-block"]')).toHaveLength(5);
  });
});


describe("撤销 / 重做（T14-b）", () => {
  /** 快捷键监听在 window 上；jsdom 里 dispatch 到 window 即可 */
  function pressKey(shift: boolean): void {
    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "z",
          metaKey: true,
          shiftKey: shift,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
  }

  it("改文字 → Cmd+Z 退回初始，Shift+Cmd+Z 再前进", () => {
    mount("t1");
    const before = latest.doc;
    const initialText = (findElement(before, "t1") as TextElement).text;
    expect(latest.canUndo, "初态不该有可撤销历史").toBe(false);

    typeInto("t1:text", "改后的标题");
    const afterEdit = latest.doc;
    expect((findElement(afterEdit, "t1") as TextElement).text).toBe("改后的标题");
    expect(latest.canUndo).toBe(true);
    expect(latest.canRedo).toBe(false);

    pressKey(false);
    expect(latest.doc, "撤销必须回到原引用，而不是等值副本").toBe(before);
    expect((findElement(latest.doc, "t1") as TextElement).text).toBe(initialText);
    expect(latest.canUndo).toBe(false);
    expect(latest.canRedo).toBe(true);

    pressKey(true);
    expect(latest.doc).toBe(afterEdit);
    expect((findElement(latest.doc, "t1") as TextElement).text).toBe("改后的标题");
    expect(latest.canRedo).toBe(false);
  });

  it("撤销后再次写入，redo 分支被丢弃", () => {
    mount("t1");
    typeInto("t1:text", "A");
    pressKey(false);
    typeInto("t1:text", "B");
    expect(latest.canRedo, "新分支产生后旧 redo 不应还在").toBe(false);
    expect((findElement(latest.doc, "t1") as TextElement).text).toBe("B");
  });

  it("拖动一次只算一步：patchFields 后一次撤销回到拖动前", () => {
    mount("t1");
    const before = latest.doc;
    act(() => {
      latest.patchFields("t1", [
        ["transform.x", 0.5],
        ["transform.y", 0.6],
      ]);
    });
    expect(latest.canUndo).toBe(true);
    pressKey(false);
    expect(latest.doc).toBe(before);
  });
});

describe("场景联动（T31）", () => {
  it("切场景 → 元素选中态清空，画布与时间轴 L2 同源换场", () => {
    mount("t1");
    expect(latest.selectedSceneId).toBe("scene-1");
    expect(latest.scene.id).toBe("scene-1");
    expect(latest.selectedElementId).toBe("t1");

    act(() => {
      latest.selectScene("scene-2");
    });

    // 判据：切场景后选中态清空——元素只在其所属场景内存在
    expect(latest.selectedElementId).toBeNull();
    expect(latest.selectedElement).toBeNull();
    // 画布场景与 selectedSceneId 必须同源，否则就是"左栏亮 A、画布画 B"
    expect(latest.selectedSceneId).toBe("scene-2");
    expect(latest.scene.id).toBe("scene-2");
    expect(latest.scene.name).toBe("内容");
  });

  it("切场景不进历史：doc 引用不变、canUndo 仍为 false", () => {
    mount("t1");
    const before = latest.doc;
    act(() => {
      latest.selectScene("scene-2");
    });
    expect(latest.doc, "选中场景不是文档真相，不该产生历史").toBe(before);
    expect(latest.canUndo).toBe(false);
  });

  it("切到第二场景改文字 → 落 scene-2，scene-1 引用不变", () => {
    mount("t1");
    act(() => {
      latest.selectScene("scene-2");
    });
    act(() => {
      latest.select("t2");
    });
    const before = latest.doc;
    const sceneOneBefore = before.scenes[0];

    typeInto("t2:text", "第二幕：改后正文");

    const after = latest.doc;
    expect((findInScene(after, "scene-2", "t2") as TextElement).text).toBe("第二幕：改后正文");
    // 写入站点按 selectedSceneId 定位；写死 scenes[0] 的旧实现会把这里写坏
    expect(after.scenes[0], "编辑第二场景却动了第一场景").toBe(sceneOneBefore);
    expect(safeParseDoc(after).success, "跨场景写入后文档不再合法").toBe(true);
  });
});

describe("T16-j resize 收成一条 element.transform", () => {
  it("一条 transform 命令写四值，一次撤销全部回退", () => {
    mount("t1");
    const before = latest.doc;
    const beforeTransform = findElement(before, "t1").transform;

    act(() => {
      latest.applyDocCommands(
        [
          {
            kind: "element.transform",
            sceneId: "scene-1",
            elementId: "t1",
            transform: { x: 0.2, y: 0.25, w: 0.5, h: 0.3 },
          },
        ],
        "resize",
      );
    });

    const after = findElement(latest.doc, "t1");
    expect(after.transform).toMatchObject({ x: 0.2, y: 0.25, width: 0.5, height: 0.3 });
    expect(latest.canUndo).toBe(true);

    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "z",
          metaKey: true,
          shiftKey: false,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(latest.doc).toBe(before);
    expect(findElement(latest.doc, "t1").transform).toEqual(beforeTransform);
  });
});

describe("T16-k command-error 可观测性", () => {
  function mountNotice(): void {
    root = createRoot(container);
    act(() => {
      root?.render(
        <EditorProvider initialDoc={INITIAL_DOC} initialSelectedId="t1">
          <CommandErrorNotice />
          <Probe />
        </EditorProvider>,
      );
    });
  }

  it("整批失败定位到第 2 条与元素 id，且一条都不落库", () => {
    mountNotice();
    const before = latest.doc;
    act(() => {
      latest.applyDocCommands(
        [
          {
            kind: "element.transform",
            sceneId: "scene-1",
            elementId: "t1",
            transform: { x: 0.2, y: 0.2, w: 0.4, h: 0.2 },
          },
          {
            kind: "element.transform",
            sceneId: "scene-1",
            elementId: "nope",
            transform: { x: 0.1, y: 0.1, w: 0.1, h: 0.1 },
          },
        ],
        "resize",
      );
    });

    expect(latest.doc, "第二条失败时整批都不应落库").toBe(before);
    expect(latest.commandError).toMatchObject({
      label: "resize",
      commandKind: "element.transform",
      elementId: "nope",
      commandIndex: 1,
      commandCount: 2,
    });

    const notice = document.querySelector('[data-role="command-error"]');
    expect(notice).not.toBeNull();
    expect(notice?.getAttribute("data-error-command")).toBe("element.transform");
    expect(notice?.getAttribute("data-error-element-id")).toBe("nope");
    expect(notice?.getAttribute("data-error-index")).toBe("1");
    expect(notice?.getAttribute("data-error-count")).toBe("2");
    const text = document.querySelector('[data-role="command-error-message"]')?.textContent ?? "";
    expect(text).toContain("第 2/2 条");
  });

  it("下一批全成功时把上一次错误清掉", () => {
    mountNotice();
    act(() => {
      latest.applyDocCommands(
        [
          {
            kind: "element.transform",
            sceneId: "scene-1",
            elementId: "nope",
            transform: { x: 0.1, y: 0.1, w: 0.1, h: 0.1 },
          },
        ],
        "resize",
      );
    });
    expect(latest.commandError).not.toBeNull();

    act(() => {
      latest.applyDocCommands(
        [
          {
            kind: "element.transform",
            sceneId: "scene-1",
            elementId: "t1",
            transform: { x: 0.2, y: 0.2, w: 0.4, h: 0.2 },
          },
        ],
        "resize",
      );
    });
    expect(latest.commandError).toBeNull();
    expect(document.querySelector('[data-role="command-error"]')).toBeNull();
  });
});

describe("T26-c3 值未变的写入不落库", () => {
  it("把现值原样写回：文档引用不变、撤销栈不进", () => {
    mount("t1");
    const before = latest.doc;
    const start = findElement(before, "t1").transform;
    act(() => {
      latest.patchFields("t1", [
        ["transform.x", start.x],
        ["transform.y", start.y],
      ]);
    });
    expect(latest.doc).toBe(before);
    expect(latest.canUndo).toBe(false);
  });

  it("反例：亚像素位移 1e-3 必须照常落库", () => {
    mount("t1");
    const before = latest.doc;
    act(() => {
      latest.patchFields("t1", [["transform.x", findElement(before, "t1").transform.x + 1e-3]]);
    });
    expect(latest.doc).not.toBe(before);
    expect(latest.canUndo).toBe(true);
  });
});
