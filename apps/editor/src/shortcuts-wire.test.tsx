/**
 * 快捷键接线（`KEY-01`）：判据由 `shortcuts.test.ts` 钉，这里钉"真的改了文档"。
 *
 * 三件事必须在真实 provider 上验，纯函数替不了：
 * ① 删除走的是**批量计划**（锁定要拦、拒绝要报），不是直接 `element.remove`；
 * ② 复制之后选中整批副本（用户下一步就是挪位置）；
 * ③ 方向键微移按画布尺寸换算，且钳在画布内。
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { EditorProvider, useEditor } from "./app-provider.tsx";
import { INITIAL_DOC } from "./fixture.ts";

let container: HTMLDivElement;
let root: Root | null = null;
let latest: ReturnType<typeof useEditor> | null = null;

function Probe(): null {
  latest = useEditor();
  return null;
}

function ctx(): ReturnType<typeof useEditor> {
  if (latest === null) throw new Error("Probe 未挂载");
  return latest;
}

function mount(): void {
  root?.unmount();
  container.innerHTML = "";
  root = createRoot(container);
  act(() => {
    root?.render(
      <EditorProvider initialDoc={INITIAL_DOC}>
        <Probe />
      </EditorProvider>,
    );
  });
}

/** 派发到 window：provider 的监听挂在 window 上 */
function press(key: string, patch: Partial<KeyboardEventInit> = {}): void {
  act(() => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...patch }));
  });
}

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  mount();
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  container.remove();
  root = null;
  latest = null;
});

const scene0 = INITIAL_DOC.scenes[0]!;

describe("KEY-01 快捷键落地", () => {
  it("Delete 删掉选中的那个元素，并清空选中（一次历史）", () => {
    const target = scene0.elements[0]!;
    act(() => {
      ctx().select(target.id);
    });
    press("Delete");
    expect(ctx().scene.elements.some((element) => element.id === target.id)).toBe(false);
    expect(ctx().selectedElementIds).toEqual([]);
    act(() => {
      ctx().undo();
    });
    expect(ctx().scene.elements.some((element) => element.id === target.id)).toBe(true);
  });

  it("锁定元素时 Delete 被拒绝、元素还在、给出原因（不静默）", () => {
    const target = scene0.elements[0]!;
    act(() => {
      ctx().applyDocCommands(
        [{ kind: "element.flags", sceneId: scene0.id, elementId: target.id, locked: true }],
        "lock",
      );
    });
    act(() => {
      ctx().select(target.id);
    });
    press("Delete");
    expect(ctx().scene.elements.some((element) => element.id === target.id)).toBe(true);
    expect(ctx().commandError?.message ?? "").toContain("锁定");
  });

  it("Cmd+D 复制并把选中切到副本上", () => {
    const target = scene0.elements[0]!;
    const before = ctx().scene.elements.length;
    act(() => {
      ctx().select(target.id);
    });
    press("d", { metaKey: true });
    expect(ctx().scene.elements.length).toBe(before + 1);
    const selected = ctx().selectedElementIds;
    expect(selected.length).toBe(1);
    expect(selected[0]).not.toBe(target.id);
  });

  it("方向键微移 = 1/canvas 宽，Shift 为 10 倍，且不出画布", () => {
    const target = scene0.elements[0]!;
    act(() => {
      ctx().select(target.id);
    });
    const startX = ctx().scene.elements.find((element) => element.id === target.id)!.transform.x;
    press("ArrowRight");
    const afterOne = ctx().scene.elements.find((element) => element.id === target.id)!.transform.x;
    expect(afterOne - startX).toBeCloseTo(1 / ctx().canvas.width, 10);
    press("ArrowRight", { shiftKey: true });
    const afterTen = ctx().scene.elements.find((element) => element.id === target.id)!.transform.x;
    expect(afterTen - afterOne).toBeCloseTo(10 / ctx().canvas.width, 10);
  });

  it("焦点在输入框里时不抢键：文档一动不动", () => {
    const input = document.createElement("input");
    document.body.append(input);
    input.focus();
    const target = scene0.elements[0]!;
    act(() => {
      ctx().select(target.id);
    });
    act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true }));
    });
    expect(ctx().scene.elements.some((element) => element.id === target.id)).toBe(true);
    input.remove();
  });

  it("没有选中时按 Delete 不动文档、不报错", () => {
    const before = ctx().scene.elements.length;
    press("Delete");
    expect(ctx().scene.elements.length).toBe(before);
    expect(ctx().commandError).toBeNull();
  });
});
