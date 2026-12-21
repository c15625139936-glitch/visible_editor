/**
 * T61 = P-04 公开页 + 下载开关 e2e（**真栈**，跑在 ve-r1）。
 *
 * `?p=<slug>` 的两条判据在单测里只能验"请求怎么发、字段怎么翻"，真正要证的是
 * 第二档在真库上真的能播、且下载开关真的能挡住导出。四段按用户会遇到的次序排：
 * ① 公开页能播，且页面带 `noindex,nofollow`（不被收录是这一档的口径）；
 * ② 下载开关关掉：导出按钮 disabled + tooltip 说清原因；
 * ③ `?export=1` 这条自动导出口也必须被拦（链接会被转发给任何人，不能只靠按钮灰）；
 * ④ 仍在生效的 `?s=` 链接（download_allowed 默认 true）：导出按钮必须可用——
 *    这条是对照，证明开关只在"该关"的时候关，不是把所有人一起关掉。
 *
 * 行由本用例直插库，理由与 T36-d 同：产生端有 data 单测，这里测**消费端**。
 * 前置与 t36d-share-flow.spec.ts 完全相同（栈起着、种子项目已保存过、5174 带
 * VITE_SUPABASE_URL 起）。
 */
import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";

import { PLAYER_URL } from "./env.ts";
import { probeStack } from "./stack-probe.ts";
import { readStackEnv } from "./stack-env.ts";

const STACK = readStackEnv();
const SUPABASE_URL = STACK.url.replace(/\/+$/, "");
const SERVICE_ROLE = STACK.serviceRole;
const PROJECT_ID = process.env["T61_PROJECT_ID"] ?? "aaaaaaaa-0000-0000-0000-000000000001";
/** 与 `SHARE_NOT_FOUND_MESSAGE` / `DOWNLOAD_DISABLED_NOTE` 逐字一致（跨 app import 会拖进 schema 依赖） */
const NOT_FOUND = "分享链接已失效或已被撤回";
const DOWNLOAD_DISABLED = "作者关闭了这份作品的下载";

function missingEnv(): string | null {
  if (SUPABASE_URL === "") {
    return `缺少 SUPABASE_URL：export 它，或写进 ${STACK.filePath}（取值见 docs 105）`;
  }
  if (SERVICE_ROLE === "") {
    return `缺少 SUPABASE_SERVICE_ROLE_KEY：export 它，或写进 ${STACK.filePath}（取值见 docs 105）`;
  }
  return null;
}

async function rest(path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: SERVICE_ROLE,
      authorization: `Bearer ${SERVICE_ROLE}`,
      "content-type": "application/json",
      ...(init.headers ?? {}),
    },
  });
}

async function latestVersion(): Promise<number> {
  const res = await rest(
    `doc_versions?project_id=eq.${PROJECT_ID}&select=version&order=version.desc&limit=1`,
  );
  const body = await res.text();
  expect(res.status, `读 doc_versions 失败：${body}`).toBe(200);
  const rows = JSON.parse(body) as { version: number }[];
  const version = rows[0]?.version;
  if (version === undefined) {
    throw new Error(`种子项目 ${PROJECT_ID} 还没有 doc_versions 行：先在编辑器里保存一次`);
  }
  return version;
}

/**
 * `share_tokens_one_live_idx` 是 (project_id) WHERE revoked_at_ms IS NULL 的部分唯一索引，
 * 两档共用一张表、一项目同时只能有一条生效行——所以每次插新行前必须先撤旧行，
 * 与 `createShareToken` 的"先撤旧再插新"同一步。
 */
async function revokeLiveTokens(): Promise<void> {
  const res = await rest(`share_tokens?project_id=eq.${PROJECT_ID}&revoked_at_ms=is.null`, {
    method: "PATCH",
    body: JSON.stringify({ revoked_at_ms: Date.now() }),
  });
  const body = await res.text();
  expect(res.status, `清掉旧的有效分享失败：${body}`).toBe(204);
}

/** 26 字符、只用 0-9a-f：落在迁移的 slug 22..64 与 base32 小写字母表内 */
function freshSlug(): string {
  return randomUUID().replace(/-/g, "").slice(0, 26);
}

async function insertShare(options: {
  readonly kind: "link" | "public";
  readonly slug: string | null;
  readonly downloadAllowed: boolean;
}): Promise<{ readonly token: string; readonly version: number; readonly slug: string | null }> {
  await revokeLiveTokens();
  const version = await latestVersion();
  const token = `${randomUUID()}${randomUUID()}`;
  const res = await rest("share_tokens", {
    method: "POST",
    body: JSON.stringify({
      token,
      project_id: PROJECT_ID,
      doc_version: version,
      created_at_ms: Date.now(),
      // public 必须 slug 且有 slug，且不能带 TTL（`share_tokens_tier_shape`）
      expires_at_ms: options.kind === "public" ? null : Date.now() + 7 * 24 * 3600 * 1000,
      kind: options.kind,
      slug: options.slug,
      download_allowed: options.downloadAllowed,
    }),
  });
  const body = await res.text();
  expect(res.status, `插 share_tokens 失败：${body}`).toBe(201);
  return { token, version, slug: options.slug };
}

async function revokeToken(token: string): Promise<void> {
  const res = await rest(`share_tokens?token=eq.${token}`, {
    method: "PATCH",
    body: JSON.stringify({ revoked_at_ms: Date.now() }),
  });
  const body = await res.text();
  expect(res.status, `撤回分享失败：${body}`).toBe(204);
}

test.describe("T61 公开页两档 + 下载开关（真栈）", () => {
  const reason = missingEnv();
  test.skip(reason !== null, reason ?? "");

  test.beforeEach(async () => {
    const probe = await probeStack(SUPABASE_URL, SERVICE_ROLE);
    test.skip(probe.state !== "ready", probe.note);
  });

  test("① 公开页：?p= 能播，且带 noindex,nofollow", async ({ page }) => {
    const slug = freshSlug();
    await insertShare({ kind: "public", slug, downloadAllowed: true });

    await page.goto(`${PLAYER_URL}/?p=${slug}`);
    await expect(page.locator('[data-role="player-error"]')).toHaveCount(0);
    await expect(page.locator('[data-role="player-stats"]')).toContainText("scene=1/");
    await expect(page.locator('[data-role="player-stage"]')).toBeVisible();

    // 收录口径（P-04）：公开页是"有链接就能看"，但"不该被搜到"
    await expect(page.locator('head meta[name="robots"]')).toHaveAttribute(
      "content",
      "noindex,nofollow",
    );
  });

  test("② 公开页 + 关闭下载：导出按钮 disabled，且 tooltip 说明原因", async ({ page }) => {
    const slug = freshSlug();
    await insertShare({ kind: "public", slug, downloadAllowed: false });

    await page.goto(`${PLAYER_URL}/?p=${slug}`);
    const exportButton = page.locator('[data-role="player-export"]');
    await expect(exportButton).toBeVisible();
    await expect(exportButton).toBeDisabled();
    await expect(exportButton).toHaveAttribute("title", "作者关闭了下载");
  });

  test("③ 关闭下载时 ?export=1 也被拦：导出行留痕，不做任何导出", async ({ page }) => {
    const slug = freshSlug();
    await insertShare({ kind: "public", slug, downloadAllowed: false });

    await page.goto(`${PLAYER_URL}/?p=${slug}&export=1`);
    await expect(page.locator('[data-role="player-export-line"]')).toContainText(
      DOWNLOAD_DISABLED,
    );
    // 进度行必须停在 idle：只要真的开始导出，这里会变成帧计数
    await expect(page.locator('[data-role="player-export-progress"]')).toHaveText("export=idle");
  });

  test("④ 对照：download_allowed 默认的 ?s= 链接，导出按钮必须可用", async ({ page }) => {
    const { token } = await insertShare({ kind: "link", slug: null, downloadAllowed: true });

    await page.goto(`${PLAYER_URL}/?s=${token}`);
    const exportButton = page.locator('[data-role="player-export"]');
    await expect(exportButton).toBeVisible();
    await expect(exportButton).toBeEnabled();
    // 私域链接不写 noindex：它靠可撤回 + TTL，不靠收录口径
    await expect(page.locator('head meta[name="robots"]')).toHaveCount(0);
  });

  test("⑤ 撤回公开页：?p= 落到「已失效或已被撤回」", async ({ page }) => {
    const slug = freshSlug();
    const { token } = await insertShare({ kind: "public", slug, downloadAllowed: true });

    await page.goto(`${PLAYER_URL}/?p=${slug}`);
    await expect(page.locator('[data-role="player-stats"]')).toContainText("scene=1/");

    await revokeToken(token);
    await page.reload();
    await expect(page.locator('[data-role="player-error"]')).toContainText(NOT_FOUND);
    await expect(page.locator('[data-role="player-stage"]')).toHaveCount(0);
  });
});
