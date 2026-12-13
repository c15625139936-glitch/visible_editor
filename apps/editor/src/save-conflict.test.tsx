/**
 * T33-c 2b：冲突采纳 + 草稿恢复（jsdom）。
 *
 * 三条路径各钉一次：CONFLICT → 徽标给服务器版本并可采纳；离线失败留下草稿 → 重挂给恢复入口，
 * 恢复即把本地内容写回文档并立刻保存；丢弃只清提示、文档不动。
 * 草稿由引擎真实写出（失败路径），所以这里不需要构造 storage 的 JSON 格式。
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
  teardown();
  vi.useRealTimers();
});

function teardown(): void {
  const mounted = root;
  act(() => {
    mounted?.unmount();
  });
  root = null;
  container.remove();
}

function fresh(): void {
  container = document.createElement("div");
  document.body.append(container);
  latest = null;
}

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

function elementX(): number | undefined {
  const element = latest?.doc.scenes[0]?.elements[0] as
    | { transform?: { x?: number } }
    | undefined;
  return element?.transform?.x;
}

/** 先用一次必然失败的保存把草稿写到 localStorage，再卸载 */
async function seedOfflineDraft(
  getDoc: () => Promise<DataResult<DocRecord>>,
  failing: () => Promise<DataResult<DocRecord>>,
): Promise<void> {
  mount({ api: { getDoc, saveDoc: failing }, projectId: "demo" });
  await settle();
  act(() => {
    latest?.patchField(firstElementId(), "transform.x", 0.4);
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(700);
  });
  await settle();
  expect(window.localStorage.getItem("autosave:demo")).not.toBeNull();
  teardown();
  fresh();
}

describe("T33-c 2b 冲突与草稿", () => {
  it("冲突：徽标给服务器版本，采纳后文档回到服务器内容", async () => {
    vi.useFakeTimers();
    const serverDoc: Doc = { ...INITIAL_DOC, title: "服务器版本" };
    const getDoc = vi.fn(async (): Promise<DataResult<DocRecord>> => okRec(INITIAL_DOC, 1));
    const saveDoc = vi.fn(
      async (): Promise<DataResult<DocRecord>> => ({
        ok: false,
        error: {
          code: "CONFLICT",
          message: "版本冲突",
          cause: { current: { projectId: "demo", doc: serverDoc, version: 2, updatedAtMs: 0 } },
        },
      }),
    );
    mount({ api: { getDoc, saveDoc }, projectId: "demo" });
    await settle();
    act(() => {
      latest?.patchField(firstElementId(), "transform.x", 0.2);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(700);
    });
    await settle();

    expect(latest?.saveStatus?.state).toBe("conflict");
    const text = container.querySelector('[data-role="save-status-text"]')?.textContent ?? "";
    expect(text).toContain("版本冲突");
    expect(text).toContain("v2");
    const accept = container.querySelector('[data-role="save-accept-server"]');
    expect(accept).not.toBeNull();
    act(() => {
      (accept as HTMLButtonElement).click();
    });
    await settle();
    expect(latest?.doc.title).toBe("服务器版本");
    expect(latest?.saveStatus?.state).toBe("idle");
    expect(latest?.saveConflict).toBeNull();
  });

  it("草稿：重挂给恢复入口，恢复即写回本地内容并立刻保存", async () => {
    vi.useFakeTimers();
    const getDoc = vi.fn(async (): Promise<DataResult<DocRecord>> => okRec(INITIAL_DOC, 1));
    const failing = vi.fn(
      async (): Promise<DataResult<DocRecord>> => ({
        ok: false,
        error: { code: "NETWORK", message: "offline" },
      }),
    );
    await seedOfflineDraft(getDoc, failing);

    const saving = vi.fn(
      async (_pid: string, doc: Doc, expectedVersion: number): Promise<DataResult<DocRecord>> =>
        okRec(doc, expectedVersion + 1),
    );
    mount({ api: { getDoc, saveDoc: saving }, projectId: "demo" });
    await settle();
    const restore = container.querySelector('[data-role="save-restore-draft"]');
    expect(restore).not.toBeNull();
    act(() => {
      (restore as HTMLButtonElement).click();
    });
    await settle();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(700);
    });
    await settle();
    expect(saving).toHaveBeenCalledTimes(1);
    expect(saving.mock.calls[0]?.[2]).toBe(1);
    expect(elementX()).toBe(0.4);
  });

  it("丢弃草稿：提示消失，文档保持服务器内容", async () => {
    vi.useFakeTimers();
    const getDoc = vi.fn(async (): Promise<DataResult<DocRecord>> => okRec(INITIAL_DOC, 1));
    const failing = vi.fn(
      async (): Promise<DataResult<DocRecord>> => ({
        ok: false,
        error: { code: "NETWORK", message: "offline" },
      }),
    );
    await seedOfflineDraft(getDoc, failing);

    const saving = vi.fn(
      async (_pid: string, doc: Doc, expectedVersion: number): Promise<DataResult<DocRecord>> =>
        okRec(doc, expectedVersion + 1),
    );
    mount({ api: { getDoc, saveDoc: saving }, projectId: "demo" });
    await settle();
    const discard = container.querySelector('[data-role="save-discard-draft"]');
    expect(discard).not.toBeNull();
    act(() => {
      (discard as HTMLButtonElement).click();
    });
    await settle();
    expect(container.querySelector('[data-role="save-restore-draft"]')).toBeNull();
    expect(window.localStorage.getItem("autosave:demo")).toBeNull();
    expect(elementX()).toBe(0.1);
    expect(saving).not.toHaveBeenCalled();
  });
});
