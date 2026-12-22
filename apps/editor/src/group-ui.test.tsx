/**
 * E-08 成组的接线用例（jsdom）：选中扩张、组区块、改组窗口、解散还原。
 *
 * 纯计划层在 `grouping.test.ts` 已经逐条断言命令序列；这里只证明"面板 + provider
 * 真的把那些命令发出去了"，所以断言看 doc 与选中集合，不看命令。
 *
 * 选择不靠画布命中（jsdom 没有布局，pointer 命中测试不可靠），而是直接调 provider
 * 的 `select` / `selectMany`——这一刀改的正是这两个函数，从它们进更贴近改动面。
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { safeParseDoc } from "@repo/schema";
import type { Doc } from "@repo/schema";
import { EditorProvider, useEditor } from "./app-provider.tsx";
import { InspectorPanel } from "./InspectorPanel.tsx";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type EditorApi = {
  doc: Doc;
  selectedElementIds: readonly string[];
  select: (id: string | null) => void;
  selectMany: (ids: readonly string[]) => void;
};

let container: HTMLDivElement;
let root: Root | null = null;
let api: EditorApi | null = null;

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
  api = null;
  container.remove();
});

function shape(id: string, start: number, duration: number) {
  return {
    id,
    type: "shape",
    shape: "rect",
    fill: "#111111",
    fillMode: "solid",
    zIndex: 0,
    locked: false,
    transform: { x: 0.1, y: 0.1, width: 0.2, height: 0.2, rotation: 0 },
    timing: { start, duration },
  };
}

function makeDoc(): Doc {
  const raw = {
    version: 1,
    id: "doc-e08",
    title: "E08 成组",
    canvas: { width: 1920, height: 1080, background: "#FFFFFF", fps: 30 },
    scenes: [
      {
        id: "s1",
        name: "S1",
        duration: 5000,
        background: "#FFFFFF",
        elements: [shape("a", 0, 1000), shape("b", 2000, 800), shape("c", 500, 500)],
        audio: [],
        animations: [],
      },
    ],
  };
  const parsed = safeParseDoc(raw);
  if (!parsed.success) throw new Error("fixture 不合法：" + JSON.stringify(parsed.error.issues));
  return parsed.data;
}

function Probe(): null {
  const { doc, selectedElementIds, select, selectMany } = useEditor();
  api = { doc, selectedElementIds, select, selectMany };
  return null;
}

function mount(doc: Doc): void {
  api = null;
  act(() => {
    root?.render(
      createElement(EditorProvider, {
        initialDoc: doc,
        children: createElement("div", null, createElement(Probe), createElement(InspectorPanel)),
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

function selectMany(ids: string[]): void {
  act(() => {
    api?.selectMany(ids);
  });
}

function selectOne(id: string): void {
  act(() => {
    api?.select(id);
  });
}

function numberInput(role: string): HTMLInputElement | null {
  return container.querySelector<HTMLInputElement>(`[data-role="${role}"]`);
}

/** 改数字框并失焦（面板监听 onBlur 提交） */
function commitNumber(role: string, value: number): void {
  const input = numberInput(role);
  if (input === null) throw new Error(`找不到输入框：${role}`);
  act(() => {
    input.value = String(value);
    // React 的 onBlur 监听的是 focusout（React 17+），派发 "blur" 不会触发合成事件
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  });
}

function sceneOf(): Doc["scenes"][number] {
  const scene = api?.doc.scenes[0];
  if (scene === undefined) throw new Error("没有场景");
  return scene;
}

function timingOf(id: string) {
  return sceneOf().elements.find((element) => element.id === id)?.timing;
}

describe("成组（E-08）", () => {
  it("多选两块 → 出现「成组」按钮，点完名册里多一组且两个成员时序相同", () => {
    mount(makeDoc());
    selectMany(["a", "b"]);
    expect(button("element-group-create")).not.toBeNull();
    expect(container.textContent).toContain("成组只改时间");

    click("element-group-create");
    const group = sceneOf().groups?.[0];
    expect(group).toBeDefined();
    expect(group?.members.map((member) => member.elementId)).toEqual(["a", "b"]);
    // 并集窗口：a 是 0–1000、b 是 2000–2800 → 0 起、2800 长
    expect(group?.timing).toEqual({ start: 0, duration: 2800 });
    expect(timingOf("a")).toEqual({ start: 0, duration: 2800 });
    expect(timingOf("b")).toEqual({ start: 0, duration: 2800 });
    // 第三个元素不受影响
    expect(timingOf("c")).toEqual({ start: 500, duration: 500 });
    // 名册里存的是成组前的旧时序
    expect(group?.members[0]?.timing).toEqual({ start: 0, duration: 1000 });
    expect(group?.members[1]?.timing).toEqual({ start: 2000, duration: 800 });
  });

  it("成组后点其中一个成员：整组被选中", () => {
    mount(makeDoc());
    selectMany(["a", "b"]);
    click("element-group-create");
    act(() => {
      api?.select(null);
    });
    expect(api?.selectedElementIds).toEqual([]);

    selectOne("a");
    expect([...(api?.selectedElementIds ?? [])].sort()).toEqual(["a", "b"]);
  });

  it("组区块：显示组窗口，改起点后两个成员的时序一起变", () => {
    mount(makeDoc());
    selectMany(["a", "b"]);
    click("element-group-create");
    selectOne("b");
    expect(button("group-start")).not.toBeNull();
    expect(container.textContent).toContain("2 个元素共用进出场");

    commitNumber("group-start", 300);
    expect(timingOf("a")).toEqual({ start: 300, duration: 2800 });
    expect(timingOf("b")).toEqual({ start: 300, duration: 2800 });
    expect(sceneOf().groups?.[0]?.timing).toEqual({ start: 300, duration: 2800 });
  });

  it("改组时长到超出场景会被夹住，不会让文档变非法", () => {
    mount(makeDoc());
    selectMany(["a", "b"]);
    click("element-group-create");
    selectOne("a");
    commitNumber("group-duration", 99999);
    expect(timingOf("a")).toEqual({ start: 0, duration: 5000 });
    expect(timingOf("b")).toEqual({ start: 0, duration: 5000 });
  });

  it("解散：名册清空，各自回到成组前的时序", () => {
    mount(makeDoc());
    selectMany(["a", "b"]);
    click("element-group-create");
    selectOne("a");
    commitNumber("group-start", 300);
    click("group-dissolve");

    expect(sceneOf().groups ?? []).toEqual([]);
    expect(timingOf("a")).toEqual({ start: 0, duration: 1000 });
    expect(timingOf("b")).toEqual({ start: 2000, duration: 800 });
    expect(timingOf("c")).toEqual({ start: 500, duration: 500 });
  });

  it("选中里混着别的组成员：成组按钮禁用并给出原因", () => {
    mount(makeDoc());
    selectMany(["a", "b"]);
    click("element-group-create");
    selectMany(["a", "c"]);
    const create = button("element-group-create");
    expect(create).not.toBeNull();
    expect(create?.disabled).toBe(true);
    // 原因写在 title 上（按钮被禁用时点不出提示条，只能靠悬停文案说清）
    expect(create?.getAttribute("title")).toContain("先解散那个组");
  });
});
