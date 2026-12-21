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
 *
 * T61 追加三条（两档 + 下载开关）：
 * ⑤ 选「公开页」-> 建的 kind 必须是 `public`、`expiresAtMs` 必须为 null、slug 长度 26，
 *    复制的是 `?p=` 而不是 `?s=`；反馈里不许出现"有效期至"（公开页没有 TTL）。
 * ⑥ 取消「允许下载」-> create 收到的 `downloadAllowed` 必须是 false（默认 true）。
 * ⑦ 已有生效分享时，档位/开关控件必须消失：它们只对"下一条"生效，
 *    留着会让人以为能改已发布的那条。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import type { Doc } from "@repo/schema";
import type { DataResult, DocRecord, ShareTier, ShareTokenRecord } from "@repo/data";
import { App } from "./App.tsx";
import { SHARE_TOKEN_TTL_MS } from "./share-flow.ts";
import { INITIAL_DOC } from "./fixture.ts";
import type { SaveTarget, ShareDraft } from "./save-session.ts";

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
  readonly creates: Array<
    readonly [string, number, number | null, ShareTier, string | null, boolean]
  >;
  readonly revokes: string[];
  readonly target: SaveTarget;
}

function makeTarget(options: {
  readonly withShare: boolean;
  readonly version: number;
  /** 库里已存在的生效令牌（`null` = 没有） */
  readonly liveToken?: string | null;
  /** 让 create 回来的档位与请求不同（模拟 0009 没上：kind 走列默认值 'link'） */
  readonly forceReturnedKind?: ShareTier;
}): Harness {
  /** `T61`：建分享现在带档位，这里把 draft 的五个字段全记下来，断言才有依据 */
  const creates: Array<readonly [string, number, number | null, ShareTier, string | null, boolean]> = [];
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
    create: async (projectId: string, draft: ShareDraft): Promise<DataResult<ShareTokenRecord>> => {
      creates.push([
        projectId,
        draft.docVersion,
        draft.expiresAtMs,
        draft.kind,
        draft.slug,
        draft.downloadAllowed,
      ] as const);
      const returnedKind = options.forceReturnedKind ?? draft.kind;
      return {
        ok: true,
        data: {
          token: "tok-" + String(draft.docVersion),
          projectId,
          docVersion: draft.docVersion,
          createdAtMs: 1000,
          revokedAtMs: null,
          // 回传建令牌时给的到期时刻：界面据此说"有效期至 X"，不是自己另算一遍
          expiresAtMs: draft.expiresAtMs,
          kind: returnedKind,
          // 模拟"kind 落到默认值 link"时 slug 也被丢掉
          slug: returnedKind === "public" ? draft.slug : null,
          downloadAllowed: draft.downloadAllowed,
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
                kind: "link",
                slug: null,
                downloadAllowed: true,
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
          kind: "link",
          slug: null,
          downloadAllowed: true,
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

function tierSelect(): HTMLSelectElement {
  const node = container.querySelector('[data-role="share-tier"]');
  if (!(node instanceof HTMLSelectElement)) throw new Error("找不到档位选择器");
  return node;
}

function downloadBox(): HTMLInputElement {
  const node = container.querySelector('[data-role="share-download"]');
  if (!(node instanceof HTMLInputElement)) throw new Error("找不到下载开关");
  return node;
}

function chooseTier(value: string): Promise<void> {
  return act(async () => {
    const select = tierSelect();
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
    await Promise.resolve();
  });
}

/**
 * 用 `click()` 而不是"改 checked + dispatch change"：React 对 checkbox 走的是
 * click 触发的受控通道，直接改 `node.checked` 会被它的值跟踪器判成"没变"而吞掉事件，
 * 这样测出来的是"事件没接上"，不是"开关没生效"。
 */
function toggleDownload(checked: boolean): Promise<void> {
  return act(async () => {
    const box = downloadBox();
    if (box.checked !== checked) box.click();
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
    // 没有 share 注入就是本地预览：这时候给个档位选择器是骗人，它不会生效
    expect(container.querySelector('[data-role="share-tier"]')).toBeNull();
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

  it("⑤ 公开页档：建 public 必须无 TTL、slug 长度 26，复制的是 ?p=", async () => {
    const harness = makeTarget({ withShare: true, version: BASELINE });
    mountApp(harness.target);
    await settle();

    // 默认档位必须是"链接（7 天）"：不选就发出去的那条，是最不容易出事的那种
    expect(tierSelect().value).toBe("link");
    expect(downloadBox().checked).toBe(true);

    await chooseTier("public");
    await clickShare();
    await settle();

    expect(harness.creates.length).toBe(1);
    const [projectId, docVersion, expiresAtMs, kind, slug, downloadAllowed] = harness.creates[0]!;
    expect([projectId, docVersion, kind, downloadAllowed]).toEqual(["demo", BASELINE, "public", true]);
    // 公开页没有到期时刻：给了 TTL 就等于偷偷变成限时页
    expect(expiresAtMs).toBeNull();
    expect(slug).not.toBeNull();
    expect((slug as string).length).toBe(26);
    // slug 只能用字母数字：出现在 URL 路径/查询里，不能带需要转义的字符
    expect(slug as string).toMatch(/^[0-9a-z]{26}$/);

    expect(prompts.length).toBe(1);
    expect(prompts[0]).toContain("/?p=" + (slug as string));
    expect(prompts[0]).not.toContain("?s=");
    expect(note()).toContain("v3");
    expect(note()).not.toContain("有效期至");
  });

  it("⑥ 取消「允许下载」：create 收到的 downloadAllowed 必须是 false", async () => {
    const harness = makeTarget({ withShare: true, version: BASELINE });
    mountApp(harness.target);
    await settle();

    await toggleDownload(false);
    await clickShare();
    await settle();

    expect(harness.creates.length).toBe(1);
    expect(harness.creates[0]![5]).toBe(false);
    // 关掉下载这件事必须出现在反馈里：分享者得知道自己关了什么
    expect(note()).toContain("下载");
  });

  it("⑦ 已有生效分享时控件仍在，且默认对齐那一条：按钮还是「撤回分享链接」", async () => {
    const LIVE = "live-" + "b".repeat(60);
    const harness = makeTarget({ withShare: true, version: BASELINE, liveToken: LIVE });
    mountApp(harness.target);
    await settle();

    expect(shareButton().getAttribute("data-share-mode")).toBe("revoke");
    expect(shareButton().textContent).toBe("撤回分享链接");
    // 上一版把控件藏起来了（"只对下一条生效"），实测用户找不到发公开页的入口。
    // 正确做法是常驻 + 默认对齐正在生效的那条：没改任何东西时按钮语义不许变。
    expect(tierSelect()).toBeTruthy();
    expect(downloadBox()).toBeTruthy();
    expect(tierSelect().value).toBe("link");
    expect(downloadBox().checked).toBe(true);
    expect(container.querySelector('[data-role="share-republish-hint"]')).toBeNull();
  });

  it("⑧ 已是链接档时切到公开页：按钮变「撤回并重新发布」，点一下 = 撤回旧 + 建新", async () => {
    const LIVE = "live-" + "c".repeat(60);
    const harness = makeTarget({ withShare: true, version: BASELINE, liveToken: LIVE });
    mountApp(harness.target);
    await settle();

    await chooseTier("public");

    // 库里一项目只能有一条有效分享：不发一个"会悄悄撤掉旧链接"的请求，而是显式化成一个动作
    expect(shareButton().textContent).toBe("撤回并重新发布");
    const hint = container.querySelector('[data-role="share-republish-hint"]')?.textContent ?? "";
    expect(hint).toContain("一项目同时只能有一条有效分享");
    expect(hint).toContain("旧链接会立刻失效");

    await clickShare();
    await settle();

    expect(harness.revokes).toEqual([LIVE]);
    expect(harness.creates.length).toBe(1);
    const [projectId, docVersion, expiresAtMs, kind, slug] = harness.creates[0]!;
    expect([projectId, docVersion, kind]).toEqual(["demo", BASELINE, "public"]);
    expect(expiresAtMs).toBeNull();
    expect((slug as string).length).toBe(26);
    // 反馈必须说清"旧的那条已经撤了"，否则用户以为两条都在
    expect(note()).toContain("旧分享已撤回");
    expect(note()).toContain("?p=");
    expect(note()).not.toContain("有效期至");
    expect(prompts[0]).toContain("/?p=");
  });

  it("⑨ 库里回来的档位与请求不一致：必须报错，不许把另一档当成成功", async () => {
    // 复现线上现象：请求 public，库里落下的是 link（典型原因：本地库没跑 0009，
    // kind 列默认值兜住，slug 被丢掉）。这时界面若照常恭喜，用户拿到的是 ?s= 链接，
    // 却在界面上看到"公开页已生成"。
    const harness = makeTarget({
      withShare: true,
      version: BASELINE,
      forceReturnedKind: "link",
    });
    mountApp(harness.target);
    await settle();

    await chooseTier("public");
    await clickShare();
    await settle();

    expect(note()).toContain("档位没落库");
    expect(note()).toContain("请求 public");
    expect(note()).toContain("库里回 link");
    // 不许把一个 ?s= 链接冒充成公开页地址发出去
    expect(prompts).toEqual([]);
    expect(note()).not.toContain("已生成公开页");
  });
});
