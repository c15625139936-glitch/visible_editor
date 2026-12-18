/**
 * T36-d 分享链路 e2e（**真栈**，跑在 ve-r1）。
 *
 * 这一刀补的是 `T36-b` 留下的空缺：`?s=` 的解析有单测，但「令牌 -> 播放页」这条链
 * 从没在真库上跑过。三段判据按用户实际会经历的次序排：
 * ① 活令牌：`5174/?s=<token>` 能播出令牌钉住的那一版；
 * ② 撤回：库侧撤回后刷新，落到「已失效或已被撤回」（服务端刻意不区分原因）；
 * ③ 优先级：**已撤回的令牌 + 合法 `?doc=` 同时出现，必须还是失效**——
 *    这是撤回语义的证据。若 `?doc=` 优先，撤回就形同虚设（加个参数就能重播）。
 *
 * 令牌由本用例直插库，不走编辑器 UI：产生端（`createShareToken`）已有 data 单测 +
 * 集成测试覆盖，这里要验的是**消费端**，不该顺带依赖登录态与页面点击。
 *
 * 前置（由调用方保证）：
 *   - ve-r1 的 Supabase 栈起着，且种子项目已保存过至少一次（`doc_versions` 有行）；
 *   - 环境里有 `SUPABASE_URL` 与 `SUPABASE_SERVICE_ROLE_KEY`（后者用 sed 从 status 里取）；
 *   - 5174 播放页带 `VITE_SUPABASE_URL` 起（否则 fetchSharedDoc 会报「缺少 VITE_SUPABASE_URL」）。
 */
import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";

import { PLAYER_URL } from "./env.ts";
import { probeStack } from "./stack-probe.ts";
import { readStackEnv } from "./stack-env.ts";

const STACK = readStackEnv();
const SUPABASE_URL = STACK.url.replace(/\/+$/, "");
const SERVICE_ROLE = STACK.serviceRole;
/** seed 里的 A 账号项目（见 packages/data/src/testing/clients） */
const PROJECT_ID = process.env["T36D_PROJECT_ID"] ?? "aaaaaaaa-0000-0000-0000-000000000001";
/** 与 `SHARE_NOT_FOUND_MESSAGE` 逐字一致；跨 app import 会拖进 schema 依赖，这里只钉句子 */
const NOT_FOUND = "分享链接已失效或已被撤回";

const MINI_DOC = {
  version: 1,
  id: "t36d-mini",
  title: "T36-d 对照文档",
  canvas: { width: 1280, height: 720, background: "#FFFFFF", fps: 30 },
  scenes: [{ id: "m1", name: "M1", duration: 500, background: "#FFFFFF" }],
};
const MINI_DOC_PARAM = Buffer.from(JSON.stringify(MINI_DOC), "utf8").toString("base64url");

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
 * 清掉该项目所有仍有效的令牌。
 *
 * `share_tokens_one_live_idx` 是 (project_id) WHERE revoked_at_ms IS NULL 的**部分唯一索引**：
 * 一项目同时只能有一条有效令牌。生产代码 `createShareToken` 的第一步就是"先撤旧、再插新"，
 * e2e 直插库必须复刻这一步，否则第二次 POST 直接 409——第一次跑就撞上了，
 * 因为库里还躺着早先手工验证 share-resolve 时留下的有效行。
 */
async function revokeLiveTokens(): Promise<void> {
  const res = await rest(`share_tokens?project_id=eq.${PROJECT_ID}&revoked_at_ms=is.null`, {
    method: "PATCH",
    body: JSON.stringify({ revoked_at_ms: Date.now() }),
  });
  const body = await res.text();
  expect(res.status, `清掉旧的有效令牌失败：${body}`).toBe(204);
}

async function insertToken(): Promise<{ readonly token: string; readonly version: number }> {
  await revokeLiveTokens();
  const version = await latestVersion();
  // 与 createShareToken 同一构造：两段 randomUUID 拼 72 字符，落在迁移的 32..128 内
  const token = `${randomUUID()}${randomUUID()}`;
  const res = await rest("share_tokens", {
    method: "POST",
    body: JSON.stringify({
      token,
      project_id: PROJECT_ID,
      doc_version: version,
      created_at_ms: Date.now(),
    }),
  });
  const body = await res.text();
  expect(res.status, `插 share_tokens 失败：${body}`).toBe(201);
  return { token, version };
}

async function revokeToken(token: string): Promise<void> {
  const res = await rest(`share_tokens?token=eq.${token}`, {
    method: "PATCH",
    body: JSON.stringify({ revoked_at_ms: Date.now() }),
  });
  const body = await res.text();
  expect(res.status, `撤回令牌失败：${body}`).toBe(204);
}

test.describe("T36-d 分享链路（真栈）", () => {
  const reason = missingEnv();
  test.skip(reason !== null, reason ?? "");

  /**
   * 钥匙齐了不等于栈活着（`T39-e`）：`missingEnv` 只看变量在不在。
   * 栈没起时这里 skip 并说明"栈没起"，而不是让第一条 REST 断言去当错误信号。
   */
  test.beforeEach(async () => {
    const probe = await probeStack(SUPABASE_URL, SERVICE_ROLE);
    test.skip(probe.state !== "ready", probe.note);
  });

  test("① 活令牌：5174/?s= 播出令牌钉住的那一版", async ({ page }) => {
    const { token, version } = await insertToken();
    console.log(`[T36-d] 令牌 ${token.slice(0, 8)}… 钉在 v${String(version)}`);

    await page.goto(`${PLAYER_URL}/?s=${token}`);
    await expect(page.locator('[data-role="player-error"]')).toHaveCount(0);
    await expect(page.locator('[data-role="player-stats"]')).toContainText("scene=1/");
    await expect(page.locator('[data-role="player-stage"]')).toBeVisible();
  });

  test("② 撤回后刷新：落到「已失效或已被撤回」", async ({ page }) => {
    const { token } = await insertToken();
    await page.goto(`${PLAYER_URL}/?s=${token}`);
    await expect(page.locator('[data-role="player-stats"]')).toContainText("scene=1/");

    await revokeToken(token);
    await page.reload();
    await expect(page.locator('[data-role="player-error"]')).toContainText(NOT_FOUND);
    await expect(page.locator('[data-role="player-stats"]')).toHaveCount(0);
  });

  test("③ 优先级：已撤回的令牌 + 合法 ?doc= 同现，仍是失效（doc 不许顶替令牌）", async ({ page }) => {
    const { token } = await insertToken();
    await revokeToken(token);

    await page.goto(`${PLAYER_URL}/?s=${token}&doc=${MINI_DOC_PARAM}`);
    await expect(page.locator('[data-role="player-error"]')).toContainText(NOT_FOUND);
    // 若 ?doc= 优先，这里会是一条单场景文档在播——正是要排除的那种"撤回失效"
    await expect(page.locator('[data-role="player-stage"]')).toHaveCount(0);
  });
});
