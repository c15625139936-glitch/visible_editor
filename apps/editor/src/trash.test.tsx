/**
 * T42-b 回收站接线（jsdom）。只钉接线，不钉视觉：
 * 面板的纯逻辑由 `@repo/editor-ui` 的 `trash-panel.test.tsx` 覆盖（5 条 Node 用例），
 * 库表语义由 `@repo/data` 的 `trash.test.ts` / `trash.integration.test.ts` 覆盖。
 *
 * ① 没注入 `trash` -> 顶栏不出现「回收站」「移到回收站」（fixture / 新作品态没有云端项目）；
 * ② 点开面板 -> 清单来自 `trash.list()`，行的名字与剩余天数来自真实入参；
 * ③ 恢复 -> `restore` 收到该 projectId，成功后**重拉清单**，该行消失；
 * ④ 「移到回收站」第一次点击只改文案、`remove` 零调用；第二次才删，删完回到空作品态。
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import type {
  DataResult,
  DocRecord,
  Project,
  TrashedProjectSummary,
} from "@repo/data";
import { App } from "./App.tsx";
import { INITIAL_DOC } from "./fixture.ts";
import type { SaveTarget, TrashOps } from "./save-session.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const BASELINE = 3;
const PROJECT_ID = "demo";

let container: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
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

function okRec(doc: typeof INITIAL_DOC, version: number): DataResult<DocRecord> {
  return { ok: true, data: { projectId: PROJECT_ID, doc, version, updatedAtMs: 0 } };
}

function summary(id: string, name: string, deletedAtMs: number): TrashedProjectSummary {
  return { id, name, updatedAtMs: deletedAtMs, deletedAtMs };
}

interface Harness {
  readonly lists: number;
  readonly restores: string[];
  readonly removes: string[];
  readonly target: SaveTarget;
}

function makeTarget(withTrash: boolean): Harness {
  const counters = { lists: 0 };
  const restores: string[] = [];
  const removes: string[] = [];
  let items: TrashedProjectSummary[] = [
    summary("p-trash-1", "旧作品", Date.now()),
    summary("p-trash-2", "更旧的", Date.now() - 3 * 24 * 60 * 60 * 1000),
  ];
  const trash: TrashOps = {
    list: async () => {
      counters.lists += 1;
      return { ok: true, data: items };
    },
    restore: async (projectId: string): Promise<DataResult<Project>> => {
      restores.push(projectId);
      items = items.filter((row) => row.id !== projectId);
      return {
        ok: true,
        data: { id: projectId, name: "恢复的", updatedAtMs: 0 } as Project,
      };
    },
    remove: async (projectId: string): Promise<DataResult<TrashedProjectSummary>> => {
      removes.push(projectId);
      return { ok: true, data: summary(projectId, "当前作品", Date.now()) };
    },
  };
  const target: SaveTarget = {
    projectId: PROJECT_ID,
    api: {
      getDoc: async () => okRec(INITIAL_DOC, BASELINE),
      saveDoc: async (_projectId, doc, expectedVersion) => okRec(doc, expectedVersion + 1),
    },
    ...(withTrash ? { trash } : {}),
  };
  return {
    get lists() {
      return counters.lists;
    },
    restores,
    removes,
    target,
  };
}

async function settle(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 3; i += 1) await Promise.resolve();
  });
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

describe("T42-b 回收站接线", () => {
  it("未注入 trash：顶栏不出现回收站与移到回收站", async () => {
    mountApp(makeTarget(false).target);
    await settle();
    expect(container.querySelector('[data-role="trash-open"]')).toBeNull();
    expect(container.querySelector('[data-role="move-to-trash"]')).toBeNull();
  });

  it("点开回收站：清单来自 trash.list()，行显示项目名与剩余天数", async () => {
    const harness = makeTarget(true);
    mountApp(harness.target);
    await settle();
    requireNode('[data-role="trash-open"]').click();
    await settle();
    expect(harness.lists).toBe(1);
    const row = requireNode('[data-role="trash-row"][data-project-id="p-trash-1"]');
    expect(row.textContent).toContain("旧作品");
    expect(container.querySelector('[data-role="trash-row-remaining"]')?.textContent).toContain("天");
  });

  it("恢复：restore 收到 projectId，成功后重拉清单，该行消失", async () => {
    const harness = makeTarget(true);
    mountApp(harness.target);
    await settle();
    requireNode('[data-role="trash-open"]').click();
    await settle();
    requireNode('[data-role="trash-restore"][data-restore-project="p-trash-1"]').click();
    await settle();
    expect(harness.restores).toEqual(["p-trash-1"]);
    // 列表必须来自重拉：本地删行也能让"该行消失"，但那会掩盖 restore 失败的情况
    expect(harness.lists).toBe(2);
    expect(container.querySelector('[data-role="trash-row"][data-project-id="p-trash-1"]')).toBeNull();
  });

  it("移到回收站：第一次只改文案、零调用；第二次才删，删完回到空作品态", async () => {
    const harness = makeTarget(true);
    mountApp(harness.target);
    await settle();
    const button = (): HTMLElement => requireNode('[data-role="move-to-trash"]');
    button().click();
    await settle();
    expect(harness.removes).toEqual([]); // 确认态不是装饰：这一条最容易被写漏
    expect(button().textContent).toContain("确认");
    button().click();
    await settle();
    expect(harness.removes).toEqual([PROJECT_ID]); // 只删当前项目
    expect(container.querySelector('[data-role="editor-topbar-title"]')?.textContent).toBe(
      INITIAL_DOC.title,
    );
    expect(container.querySelector('[data-role="trash-open"]')).toBeNull();
  });
});
