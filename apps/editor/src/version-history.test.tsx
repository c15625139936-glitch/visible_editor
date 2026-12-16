/**
 * T41-b 版本历史面板接线（jsdom）。只钉接线：引擎（adopt/version）由
 * `@repo/data` 的 autosave.test.ts 覆盖，面板形状由 `@repo/editor-ui` 的
 * version-history.test.tsx 覆盖。
 *
 * ① 没有 `versions` 注入 -> 顶栏不出现「历史」按钮（fixture / 新作品态本就没有入口）；
 * ② 点开 -> 清单来自 `versions.list(projectId, limit)`，当前行不给回滚按钮；
 * ③ 点回滚 -> `restore` 收到的 expectedVersion 是**会话基线**（hydrate 得到的 3），
 *    成功后标题换成回滚内容、v4 成为「当前」；
 * ④ 回滚后继续编辑 -> saveDoc 拿回滚返回的 v4 当基线。这是台账口径
 *    「回滚后可继续编辑」在界面层的唯一证据。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import type { ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import type { Doc } from "@repo/schema";
import type { DataResult, DocRecord, DocVersionSummary } from "@repo/data";
import { App } from "./App.tsx";
import { EditorProvider, useEditor } from "./app-provider.tsx";
import { INITIAL_DOC } from "./fixture.ts";
import type { SaveTarget } from "./save-session.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const BASELINE = 3;
const RESTORED: Doc = { ...INITIAL_DOC, title: "回滚后的标题" };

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

interface Harness {
  readonly saves: number[];
  readonly restores: Array<readonly [number, number]>;
  readonly lists: Array<readonly [string, number | undefined]>;
  readonly target: SaveTarget;
}

function makeTarget(withVersions: boolean): Harness {
  const saves: number[] = [];
  const restores: Array<readonly [number, number]> = [];
  const lists: Array<readonly [string, number | undefined]> = [];
  let items: DocVersionSummary[] = [
    { version: BASELINE, createdAtMs: 3000 },
    { version: 2, createdAtMs: 2000 },
    { version: 1, createdAtMs: 1000 },
  ];
  const versions = {
    list: async (projectId: string, limit?: number): Promise<DataResult<DocVersionSummary[]>> => {
      lists.push([projectId, limit] as const);
      return { ok: true, data: items };
    },
    restore: async (
      _projectId: string,
      targetVersion: number,
      expectedVersion: number,
    ): Promise<DataResult<DocRecord>> => {
      restores.push([targetVersion, expectedVersion] as const);
      items = [{ version: expectedVersion + 1, createdAtMs: 9000 }, ...items];
      return okRec(RESTORED, expectedVersion + 1);
    },
  };
  const target: SaveTarget = {
    projectId: "demo",
    api: {
      getDoc: async () => okRec(INITIAL_DOC, BASELINE),
      saveDoc: async (_projectId, doc, expectedVersion) => {
        saves.push(expectedVersion);
        return okRec(doc, expectedVersion + 1);
      },
    },
    ...(withVersions ? { versions } : {}),
  };
  return { saves, restores, lists, target };
}

async function settle(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 3; i += 1) await Promise.resolve();
  });
}

function firstElementId(): string {
  const element = INITIAL_DOC.scenes[0]?.elements[0];
  if (element === undefined) throw new Error("fixture 无元素");
  return element.id;
}

function requireNode(selector: string): HTMLElement {
  const node = container.querySelector(selector);
  if (!(node instanceof HTMLElement)) throw new Error("找不到 " + selector);
  return node;
}

function mountApp(target: SaveTarget): void {
  root = createRoot(container);
  act(() => {
    root?.render(createElement(App, { initialDoc: INITIAL_DOC, saveTarget: target }));
  });
}

function mountProvider(target: SaveTarget): void {
  root = createRoot(container);
  const children = [createElement(Probe, { key: "probe" })];
  const props = { initialDoc: INITIAL_DOC, children, saveTarget: target };
  act(() => {
    root?.render(createElement(EditorProvider, props as ComponentProps<typeof EditorProvider>));
  });
}

function clickOpen(): void {
  requireNode('[data-role="version-history-open"]').click();
}

function clickRollback(version: number): void {
  requireNode(
    '[data-role="version-rollback"][data-rollback-version="' + String(version) + '"]',
  ).click();
}

describe("T41-b 版本历史接线", () => {
  it("未注入 versions：顶栏不出现「历史」按钮", async () => {
    mountApp(makeTarget(false).target);
    await settle();
    expect(container.querySelector('[data-role="version-history-open"]')).toBeNull();
  });

  it("点开面板：清单来自 list(projectId, limit)，当前行不给回滚按钮", async () => {
    const harness = makeTarget(true);
    mountApp(harness.target);
    await settle();
    await act(async () => {
      clickOpen();
    });
    await settle();

    expect(harness.lists.length).toBe(1);
    expect(harness.lists[0]?.[0]).toBe("demo");
    expect(container.querySelectorAll('[data-role="version-row"]').length).toBe(3);
    const current = container.querySelector('[data-role="version-row"][data-current="true"]');
    expect(current?.getAttribute("data-version")).toBe(String(BASELINE));
    expect(current?.querySelector('[data-role="version-rollback"]')).toBeNull();
    expect(container.querySelectorAll('[data-role="version-rollback"]').length).toBe(2);
  });

  it("点回滚：expectedVersion 是会话基线，成功后标题与「当前」都变", async () => {
    vi.useFakeTimers();
    const harness = makeTarget(true);
    mountApp(harness.target);
    await settle();
    await act(async () => {
      clickOpen();
    });
    await settle();
    await act(async () => {
      clickRollback(1);
    });
    await settle();

    expect(harness.restores).toEqual([[1, BASELINE]]);
    expect(container.querySelector('[data-role="editor-topbar-title"]')?.textContent).toBe(
      "回滚后的标题",
    );
    expect(
      container
        .querySelector('[data-role="version-row"][data-current="true"]')
        ?.getAttribute("data-version"),
    ).toBe(String(BASELINE + 1));
  });

  it("回滚后继续编辑：saveDoc 用回滚返回的 v4 当基线", async () => {
    vi.useFakeTimers();
    const harness = makeTarget(true);
    mountProvider(harness.target);
    await settle();

    await act(async () => {
      const history = latest?.versionHistory;
      if (history === null || history === undefined) {
        throw new Error("Provider 应暴露 versionHistory");
      }
      const result = await history.rollback(1);
      expect(result.ok).toBe(true);
    });
    expect(harness.restores).toEqual([[1, BASELINE]]);

    act(() => {
      latest?.patchField(firstElementId(), "transform.x", 0.25);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(700);
    });
    await settle();

    expect(harness.saves).toEqual([BASELINE + 1]);
  });
});
