/**
 * T36-c 顶栏分享入口的接线（jsdom）。
 *
 * 三条判据都是「界面行为」，不是「能调通接口」：
 * ① 没有 `share` 注入（fixture / 未配 Supabase）-> 按钮文案必须含「未分享」，
 *    点击走 `?doc=`，且数据层一次都没被调（不能假装自己在分享）；
 * ② 有 `share` 注入 -> 点击调 `create(projectId, 会话基线版本)`，复制的是 `?s=`；
 * ③ 云端还没建行（getDoc -> NOT_FOUND，版本 0）-> 拦住、给原因，**不建令牌**——
 *    否则会生成一条钉在空版本的链接。
 * ④（T36-e）库里已有一条生效令牌 -> 按钮变「撤回分享链接」，点它只调 `revoke`、
 *    不新建令牌，并把"旧链接会失效"写进反馈。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import type { Doc } from "@repo/schema";
import type { DataResult, DocRecord, ShareTokenRecord } from "@repo/data";
import { App } from "./App.tsx";
import { SHARE_TOKEN_TTL_MS } from "./share-flow.ts";
import { INITIAL_DOC } from "./fixture.ts";
import type { SaveTarget } from "./save-session.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const BASELINE = 3;

let container: HTMLDivElement;
let root: Root | null = null;
let prompts: string[] = [];

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  window.localStorage.clear();
  prompts = [];
  // 无权限 / jsdom 里没有 navigator.clipboard：TopBar 会走 prompt 兜底，正好可以在这里取证
  window.prompt = (_message?: string, value?: string): string | null => {
    prompts.push(String(value ?? ""));
    return null;
  };
});

afterEach(() => {
  const mounted = root;
  act(() => {
    mounted?.unmount();
  });
  root = null;
  container.remove();
});

function okRec(doc: Doc, version: number): DataResult<DocRecord> {
  return { ok: true, data: { projectId: "demo", doc, version, updatedAtMs: 0 } };
}

interface Harness {
  readonly creates: Array<readonly [string, number, number | null]>;
  readonly revokes: string[];
  readonly target: SaveTarget;
}

function makeTarget(options: {
  readonly withShare: boolean;
  readonly version: number;
  /** 库里已存在的生效令牌（`null` = 没有） */
  readonly liveToken?: string | null;
}): Harness {
  const creates: Array<readonly [string, number, number | null]> = [];
  const revokes: string[] = [];
  const api = {
    getDoc: async (): Promise<DataResult<DocRecord>> =>
      options.version === 0
        ? { ok: false, error: { code: "NOT_FOUND", message: "还没有云端文档" } }
        : okRec(INITIAL_DOC, options.version),
    saveDoc: async (_projectId: string, doc: Doc, expectedVersion: number) =>
      okRec(doc, expectedVersion + 1),
  };
  const liveToken = options.liveToken ?? null;
  const share = {
    create: async (
      projectId: string,
      docVersion: number,
      expiresAtMs: number | null,
    ): Promise<DataResult<ShareTokenRecord>> => {
      creates.push([projectId, docVersion, expiresAtMs] as const);
      return {
        ok: true,
        data: {
          token: "tok-" + String(docVersion),
          projectId,
          docVersion,
          createdAtMs: 1000,
          revokedAtMs: null,
          // 回传建令牌时给的到期时刻：界面据此说"有效期至 X"，不是自己另算一遍
          expiresAtMs,
        },
      };
    },
    list: async (projectId: string): Promise<DataResult<ShareTokenRecord[]>> => ({
      ok: true,
      data:
        liveToken === null
          ? []
          : [
              {
                token: liveToken,
                projectId,
                docVersion: options.version,
                createdAtMs: 1000,
                revokedAtMs: null,
                expiresAtMs: null,
              },
            ],
    }),
    revoke: async (token: string): Promise<DataResult<ShareTokenRecord>> => {
      revokes.push(token);
      return {
        ok: true,
        data: {
          token,
          projectId: "demo",
          docVersion: options.version,
          createdAtMs: 1000,
          revokedAtMs: 2000,
          expiresAtMs: null,
        },
      };
    },
  };
  const target: SaveTarget = {
    projectId: "demo",
    api,
    ...(options.withShare ? { share } : {}),
  };
  return { creates, revokes, target };
}

async function settle(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 4; i += 1) await Promise.resolve();
  });
}

function mountApp(target: SaveTarget): void {
  root = createRoot(container);
  act(() => {
    root?.render(createElement(App, { initialDoc: INITIAL_DOC, saveTarget: target }));
  });
}

function shareButton(): HTMLButtonElement {
  const node = container.querySelector('[data-role="editor-topbar-share"]');
  if (!(node instanceof HTMLButtonElement)) throw new Error("找不到顶栏分享按钮");
  return node;
}

function note(): string {
  return container.querySelector('[data-role="share-note"]')?.textContent ?? "";
}

function clickShare(): Promise<void> {
  return act(async () => {
    shareButton().click();
    await Promise.resolve();
  });
}

describe("T36-c 顶栏分享入口", () => {
  it("① 无 share 注入：文案含「未分享」，点击走 ?doc=，且不调数据层", async () => {
    const harness = makeTarget({ withShare: false, version: BASELINE });
    mountApp(harness.target);
    await settle();

    expect(shareButton().getAttribute("data-share-mode")).toBe("local");
    expect(shareButton().textContent).toContain("未分享");

    await clickShare();
    expect(prompts.length).toBe(1);
    expect(prompts[0]).toContain("/?doc=");
    expect(prompts[0]).not.toContain("?s=");
    expect(harness.creates).toEqual([]);
  });

  it("② 有 share 注入：按会话基线建令牌，复制 ?s=", async () => {
    const harness = makeTarget({ withShare: true, version: BASELINE });
    mountApp(harness.target);
    await settle();

    expect(shareButton().getAttribute("data-share-mode")).toBe("token");
    expect(shareButton().textContent).toBe("生成分享链接");

    await clickShare();
    await settle();

    // T36-g：第三个参数必须是"现在 + 7 天"，不是 null（那是一条永不失效的链接）
    expect(harness.creates.length).toBe(1);
    const [projectId, docVersion, expiresAtMs] = harness.creates[0]!;
    expect([projectId, docVersion]).toEqual(["demo", BASELINE]);
    if (expiresAtMs === null) throw new Error("新生成的链接不能是不限期（那是老链接的语义）");
    expect(expiresAtMs - Date.now()).toBeGreaterThan(SHARE_TOKEN_TTL_MS - 60_000);
    expect(expiresAtMs - Date.now()).toBeLessThan(SHARE_TOKEN_TTL_MS + 5_000);
    expect(prompts.length).toBe(1);
    expect(prompts[0]).toContain("/?s=tok-3");
    expect(prompts[0]).not.toContain("doc=");
    expect(note()).toContain("v3");
    // 新建的就是限时链接：反馈里有到期时刻，用户才知道什么时候会失效
    expect(note()).toContain("有效期至");
  });

  it("③ 云端还没建行（版本 0）：拦住并给原因，不建令牌", async () => {
    const harness = makeTarget({ withShare: true, version: 0 });
    mountApp(harness.target);
    await settle();

    await clickShare();
    await settle();

    expect(harness.creates).toEqual([]);
    expect(prompts).toEqual([]);
    expect(note()).toContain("还没在云端建行");
  });

  it("④ 已有生效令牌：按钮变「撤回分享链接」，点它只撤回、不新建", async () => {
    const LIVE = "live-" + "a".repeat(60);
    const harness = makeTarget({ withShare: true, version: BASELINE, liveToken: LIVE });
    mountApp(harness.target);
    await settle();

    expect(shareButton().getAttribute("data-share-mode")).toBe("revoke");
    expect(shareButton().textContent).toBe("撤回分享链接");
    // 进页面就该说清「哪一条在生效、钉的哪一版」，否则用户无从判断分享出去的是什么
    expect(note()).toContain("v3");
    // 历史令牌是 null = 不限期：这里必须直说，不能把它也说成"7 天内有效"
    expect(note()).toContain("不限期");

    await clickShare();
    await settle();

    expect(harness.revokes).toEqual([LIVE]);
    expect(harness.creates).toEqual([]);
    expect(prompts).toEqual([]);
    expect(note()).toContain("失效");
    // 撤回成功之后按钮回到「生成」，而不是继续显示「撤回」
    expect(shareButton().getAttribute("data-share-mode")).toBe("token");
    expect(shareButton().textContent).toBe("生成分享链接");
  });
});
