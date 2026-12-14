/**
 * T15-a 多选状态模型（jsdom）。
 *
 * 只测 provider 的集合语义：替换式 select、Shift 式 toggle、整体 selectMany、
 * 末位主选中、切场景清空、失效 id 自动清理。画布落点/框选属 T15-b，不在本刀。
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

describe("T15-a 多选状态模型", () => {
  it("fixture 首场景至少两个元素（后续用例依赖）", () => {
    expect(scene0.elements.length).toBeGreaterThan(1);
  });

  it("select 是替换式：第二次 select 只留一个，末位即主选中", () => {
    const a = scene0.elements[0]!.id;
    const b = scene0.elements[1]!.id;
    act(() => {
      ctx().select(a);
    });
    expect(ctx().selectedElementIds).toEqual([a]);
    expect(ctx().selectedElementId).toBe(a);
    act(() => {
      ctx().select(b);
    });
    expect(ctx().selectedElementIds).toEqual([b]);
    expect(ctx().selectedElementId).toBe(b);
  });

  it("select(null) 清空集合与主选中", () => {
    act(() => {
      ctx().select(scene0.elements[0]!.id);
    });
    act(() => {
      ctx().select(null);
    });
    expect(ctx().selectedElementIds).toEqual([]);
    expect(ctx().selectedElementId).toBeNull();
    expect(ctx().selectedElement).toBeNull();
  });

  it("selectToggle 追加再移除，顺序即点选顺序", () => {
    const a = scene0.elements[0]!.id;
    const b = scene0.elements[1]!.id;
    act(() => {
      ctx().selectToggle(a);
    });
    act(() => {
      ctx().selectToggle(b);
    });
    expect(ctx().selectedElementIds).toEqual([a, b]);
    expect(ctx().selectedElementId).toBe(b);
    act(() => {
      ctx().selectToggle(a);
    });
    expect(ctx().selectedElementIds).toEqual([b]);
    expect(ctx().selectedElements).toHaveLength(1);
  });

  it("selectMany 整体替换；失效 id 会被清理，切场景清空", () => {
    const a = scene0.elements[0]!.id;
    act(() => {
      ctx().selectMany([a, "ghost-id"]);
    });
    expect(ctx().selectedElementIds).toEqual([a]);
    act(() => {
      ctx().selectMany([a, scene0.elements[1]!.id]);
    });
    expect(ctx().selectedElements).toHaveLength(2);
    act(() => {
      ctx().selectScene(INITIAL_DOC.scenes[1]!.id);
    });
    expect(ctx().selectedElementIds).toEqual([]);
  });
});
