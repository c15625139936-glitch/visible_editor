/**
 * T33-c 2a 保存会话接线（jsdom）。
 *
 * 引擎（防抖 / 冲突 / 草稿）已由 `@repo/data` 的 autosave.test.ts 覆盖，这里只钉接线：
 * ① 没注入 saveTarget 时状态为 null、徽标不出现；
 * ② 改动经 store 订阅喂给会话，防抖到点保存一次，并带上 hydrate 得到的版本号；
 * ③ 防抖窗口内多次改动只存一次；失败转 offline 且草稿落在 localStorage。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import type { ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import type { Doc } from "@repo/schema";
import type { DataResult, DocRecord } from "@repo/data";
import { EditorProvider, useEditor } from "./app-provider.tsx";
import { SaveStatusBadge } from "./App.tsx";
import { INITIAL_DOC } from "./fixture.ts";
import type { SaveTarget } from "./save-session.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root | null = null;
let latest: ReturnType<typeof useEditor> | null = null;

function Probe(): null {
  latest = useEditor();
  return null;
}

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  latest = null;
  window.localStorage.clear();
});

afterEach(() => {
  const mounted = root;
  act(() => {
    mounted?.unmount();
  });
  root = null;
  container.remove();
  vi.useRealTimers();
});

function okRec(doc: Doc, version: number): DataResult<DocRecord> {
  return { ok: true, data: { projectId: "demo", doc, version, updatedAtMs: 0 } };
}

function mount(saveTarget?: SaveTarget): void {
  root = createRoot(container);
  const children = [
    createElement(SaveStatusBadge, { key: "badge" }),
    createElement(Probe, { key: "probe" }),
  ];
  const props = {
    initialDoc: INITIAL_DOC,
    children,
    ...(saveTarget === undefined ? {} : { saveTarget }),
  };
  act(() => {
    root?.render(createElement(EditorProvider, props as ComponentProps<typeof EditorProvider>));
  });
}

async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

function firstElementId(): string {
  const scene = INITIAL_DOC.scenes[0];
  const element = scene?.elements[0];
  if (element === undefined) throw new Error("fixture 无元素");
  return element.id;
}

describe("T33-c 2a 保存会话", () => {
  it("未注入 saveTarget：状态为 null，不渲染徽标", async () => {
    mount();
    await settle();
    expect(latest?.saveStatus).toBeNull();
    expect(container.querySelector('[data-role="save-status"]')).toBeNull();
  });

  it("改动 -> 防抖后保存一次，带版本号，徽标转已保存", async () => {
    vi.useFakeTimers();
    const getDoc = vi.fn(async (): Promise<DataResult<DocRecord>> => okRec(INITIAL_DOC, 1));
    const saveDoc = vi.fn(
      async (_pid: string, doc: Doc, expectedVersion: number): Promise<DataResult<DocRecord>> =>
        okRec(doc, expectedVersion + 1),
    );
    mount({ api: { getDoc, saveDoc }, projectId: "demo" });
    await settle();
    expect(latest?.saveStatus?.state).toBe("idle");

    act(() => {
      latest?.patchField(firstElementId(), "transform.x", 0.25);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(700);
    });
    await settle();

    expect(saveDoc).toHaveBeenCalledTimes(1);
    expect(saveDoc.mock.calls[0]?.[2]).toBe(1);
    expect(latest?.saveStatus?.state).toBe("saved");
    const badge = container.querySelector('[data-role="save-status"]');
    expect(badge).not.toBeNull();
    expect(badge?.textContent ?? "").toContain("已保存");
  });

  it("防抖窗口内两次改动只存一次；失败转 offline 并落草稿", async () => {
    vi.useFakeTimers();
    const getDoc = vi.fn(async (): Promise<DataResult<DocRecord>> => okRec(INITIAL_DOC, 1));
    const saveDoc = vi.fn(
      async (_pid: string, doc: Doc, expectedVersion: number): Promise<DataResult<DocRecord>> =>
        okRec(doc, expectedVersion + 1),
    );
    mount({ api: { getDoc, saveDoc }, projectId: "demo" });
    await settle();

    act(() => {
      latest?.patchField(firstElementId(), "transform.x", 0.2);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    act(() => {
      latest?.patchField(firstElementId(), "transform.x", 0.3);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(700);
    });
    await settle();
    expect(saveDoc).toHaveBeenCalledTimes(1);

    saveDoc.mockImplementation(async () => ({
      ok: false,
      error: { code: "NETWORK", message: "offline" },
    }));
    act(() => {
      latest?.patchField(firstElementId(), "transform.x", 0.4);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(700);
    });
    await settle();
    expect(latest?.saveStatus?.state).toBe("offline");
    expect(window.localStorage.getItem("autosave:demo")).not.toBeNull();
  });
});
