/**
 * `P-08` 顶栏「访问统计」入口的**接线**用例。
 *
 * 为什么要单独一条：`ShareSource` 在 provider 里是**逐字段拼出来的对象**，
 * 上一版只在类型里加了 `stats`、忘了在拼装处搬一次，于是顶栏永远拿不到它，
 * 入口一个都不出现（真机照片里只有「撤回分享链接」）。这种"类型对、运行时空"的
 * bug 只有把整条链跑起来才看得见，所以这里从 `SaveTarget.share.stats` 一路断言到按钮。
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import type { Doc } from "@repo/schema";
import type { DataResult, DocRecord, ShareTokenRecord } from "@repo/data";
import { App } from "./App.tsx";
import { INITIAL_DOC } from "./fixture.ts";
import type { SaveTarget } from "./save-session.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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

function liveRecord(token: string): ShareTokenRecord {
  return {
    token,
    projectId: "demo",
    docVersion: 3,
    createdAtMs: 1000,
    revokedAtMs: null,
    expiresAtMs: null,
    kind: "link",
    slug: null,
    downloadAllowed: true,
  };
}

function makeTarget(withStats: boolean): SaveTarget {
  const api = {
    getDoc: async (): Promise<DataResult<DocRecord>> => ({
      ok: true,
      data: { projectId: "demo", doc: INITIAL_DOC as Doc, version: 3, updatedAtMs: 0 },
    }),
    saveDoc: async (_pid: string, doc: Doc, expectedVersion: number): Promise<DataResult<DocRecord>> => ({
      ok: true,
      data: { projectId: "demo", doc, version: expectedVersion + 1, updatedAtMs: 0 },
    }),
  };
  const share = {
    create: async (): Promise<DataResult<ShareTokenRecord>> => ({ ok: true, data: liveRecord("tok-new") }),
    list: async (): Promise<DataResult<ShareTokenRecord[]>> => ({ ok: true, data: [liveRecord("tok-live")] }),
    revoke: async (): Promise<DataResult<ShareTokenRecord>> => ({ ok: true, data: liveRecord("tok-live") }),
    ...(withStats
      ? {
          stats: async () =>
            ({
              ok: true as const,
              data: {
                sessions: 1,
                avgWatchedMs: 1000,
                finishedSessions: 0,
                avgSceneCount: 1,
                buckets: [{ scene: 0, count: 1 }],
                truncated: false,
              },
            }),
        }
      : {}),
  };
  return { projectId: "demo", api, share };
}

async function mount(target: SaveTarget): Promise<void> {
  root = createRoot(container);
  act(() => {
    root?.render(createElement(App, { initialDoc: INITIAL_DOC, saveTarget: target }));
  });
  await act(async () => {
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
  });
}

describe("顶栏访问统计入口", () => {
  it("宿主注入 stats 且已有生效分享 → 出现「访问统计」", async () => {
    await mount(makeTarget(true));
    expect(container.querySelector('[data-role="play-stats-toggle"]')?.textContent).toContain("访问统计");
  });

  it("宿主没注入 stats → 不出现入口（宁可没有，也不给一个点开就报错的按钮）", async () => {
    await mount(makeTarget(false));
    expect(container.querySelector('[data-role="play-stats-toggle"]')).toBeNull();
  });
});
