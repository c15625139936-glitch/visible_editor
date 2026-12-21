/**
 * T63 = P-06 导出静帧 PNG 的 e2e（**真浏览器**）。
 *
 * 单测能证"帧怎么求、尺寸怎么取整、文件名怎么拼"，证不了两件事：
 *   ① 无手势打开 `?still=1` 时，Chromium 会不会真的让 PNG 落地（与 EXP-08 同一类风险）；
 *   ② 真下下来的**是不是 PNG**——文件名是自己拼的，扩展名不是证据，魔数才是。
 * 所以第一条用例不只看 `download` 事件，还读产物头 8 字节必须等于 `89 50 4E 47 0D 0A 1A 0A`。
 *
 * 第三条用例要一条"关闭下载"的分享：行由本用例直插库（与 T36-d / T61 同法）——
 * 产生端有 data 单测，这里测消费端。栈未起或没配 service role 时整组 skip。
 */
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";

import { expect, test } from "@playwright/test";

import { PLAYER_URL } from "./env.ts";
import { probeStack } from "./stack-probe.ts";
import { readStackEnv } from "./stack-env.ts";

const STACK = readStackEnv();
const SUPABASE_URL = STACK.url.replace(/\/+$/, "");
const SERVICE_ROLE = STACK.serviceRole;
const PROJECT_ID = process.env["T63_PROJECT_ID"] ?? "aaaaaaaa-0000-0000-0000-000000000001";
/** 与 `DOWNLOAD_DISABLED_NOTE` 逐字一致 */
const DOWNLOAD_DISABLED = "作者关闭了这份作品的下载";

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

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

/** `share_tokens_one_live_idx` 是 (project_id) WHERE revoked_at_ms IS NULL，插新行前必先撤旧行 */
async function revokeLiveTokens(): Promise<void> {
  const res = await rest(`share_tokens?project_id=eq.${PROJECT_ID}&revoked_at_ms=is.null`, {
    method: "PATCH",
    body: JSON.stringify({ revoked_at_ms: Date.now() }),
  });
  const body = await res.text();
  expect(res.status, `清掉旧的有效分享失败：${body}`).toBe(204);
}

async function insertNoDownloadLink(): Promise<string> {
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
      expires_at_ms: Date.now() + 7 * 24 * 3600 * 1000,
      kind: "link",
      slug: null,
      download_allowed: false,
    }),
  });
  const body = await res.text();
  expect(res.status, `插 share_tokens 失败：${body}`).toBe(201);
  return token;
}

/** 640×360 的作品，1 秒一场景——尺寸写死是为了让文件名与像素数都能逐字断言 */
const TOTAL_MS = 1000;

function encodeDoc(doc: unknown): string {
  return Buffer.from(JSON.stringify(doc), "utf8").toString("base64url");
}

function makeDoc(): unknown {
  return {
    version: 1,
    id: "t63-mini",
    title: "T63 导出静帧",
    canvas: { width: 640, height: 360, background: "#FFFFFF", fps: 30 },
    scenes: [
      {
        id: "s1",
        name: "S1",
        duration: TOTAL_MS,
        background: "#FFFFFF",
        audio: [],
        animations: [],
        elements: [
          {
            id: "t1",
            type: "text",
            name: "标题",
            text: "静帧",
            transform: { x: 0.1, y: 0.35, width: 0.6, height: 0.3, rotation: 0 },
            opacity: 1,
            zIndex: 1,
            locked: false,
            timing: { start: 0, duration: TOTAL_MS },
            style: {
              fontSize: 48,
              fontFamily: "system-ui",
              fontWeight: 700,
              color: "#111111",
              align: "left",
              lineHeight: 1.4,
              letterSpacing: 0,
            },
          },
        ],
      },
    ],
  };
}

const DOC_PARAM = encodeDoc(makeDoc());

test.describe("T63 导出静帧 PNG", () => {
  /**
   * **为什么每次 goto 都带 `waitUntil: "commit"`、且下载监听必须提前挂**：
   *
   * 这一页在文档加载过程中就触发下载（`?still=1` 的 effect 在首帧渲染后立刻跑）。
   * Chromium 遇到"加载中就下载"会把这次导航当成下载而取消文档加载，
   * 于是 `goto` 默认的 `load` 永远等不到，最终报 `net::ERR_ABORTED`——
   * 在 Mac 上三个用例就是这么整组挂掉的，而页面本身完全正常（VM 里
   * headless shell 上同样代码能拿到 `still-t0-640x360.png`）。
   *
   * 同理，`waitForEvent("download")` 必须在 `goto` **之前**开始等：
   * 事件在毫秒级就发完了，等页面可见再去等，等的是一个已经过去的事件。
   */
  test("① ?still=1 无手势落一张真 PNG：文件名带 t 与尺寸，文件魔数是 PNG", async ({ page }) => {
    test.setTimeout(120_000);
    const downloaded = page.waitForEvent("download", { timeout: 60_000 });
    await page.goto(`${PLAYER_URL}/?doc=${DOC_PARAM}&still=1`, { waitUntil: "commit" });
    const download = await downloaded;
    expect(download.suggestedFilename()).toBe("still-t0-640x360.png");

    await expect(page.locator('[data-role="player-error"]')).toHaveCount(0);
    await expect(page.locator('[data-role="player-stage"]')).toBeVisible({ timeout: 20_000 });

    // 扩展名是页面自己拼的，不当证据：读产物头 8 字节
    const path = await download.path();
    expect(path, "下载没有落到临时文件").not.toBeNull();
    const bytes = await readFile(path as string);
    expect(bytes.subarray(0, 8).equals(PNG_MAGIC)).toBe(true);

    // 状态行：尺寸 / t / 字节数 / 文件名 四件都在，且字节数与真文件一致
    const line = page.locator('[data-role="player-still"]');
    await expect(line).toContainText("still=640x360 t=0 bytes=");
    await expect(line).toContainText("file=still-t0-640x360.png");
    await expect(line).toContainText(`bytes=${String(bytes.byteLength)}`);
  });

  test("② `?still=`（值空）不拍：只认 1，不是「有这个参数就拍」", async ({ page }) => {
    test.setTimeout(60_000);
    let downloads = 0;
    page.on("download", () => {
      downloads += 1;
    });
    await page.goto(`${PLAYER_URL}/?doc=${DOC_PARAM}&still=`, { waitUntil: "commit" });
    await expect(page.locator('[data-role="player-stage"]')).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(5_000);
    expect(downloads).toBe(0);
    // 连状态行都不该出现：没拍就不留痕，避免"看起来拍了但没文件"
    await expect(page.locator('[data-role="player-still"]')).toHaveCount(0);
  });

  test("③ 关闭下载的分享：?s=…&still=1 只留一行说明，不下文件", async ({ page }) => {
    const reason = missingEnv();
    test.skip(reason !== null, reason ?? "");
    const probe = await probeStack(SUPABASE_URL, SERVICE_ROLE);
    test.skip(probe.state !== "ready", probe.note);

    test.setTimeout(90_000);
    const token = await insertNoDownloadLink();
    let downloads = 0;
    page.on("download", () => {
      downloads += 1;
    });

    await page.goto(`${PLAYER_URL}/?s=${token}&still=1`, { waitUntil: "commit" });
    await expect(page.locator('[data-role="player-error"]')).toHaveCount(0);
    await expect(page.locator('[data-role="player-stage"]')).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('[data-role="player-still"]')).toContainText(DOWNLOAD_DISABLED);
    await page.waitForTimeout(2_000);
    expect(downloads).toBe(0);
  });
});
