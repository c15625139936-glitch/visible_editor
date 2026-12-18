/**
 * `EXP-08` 的真·实测：不带任何用户手势打开 `?export=1`，浏览器**会不会**让下载落地。
 *
 * 为什么要真测：这条链要在"用户点了编辑器里的『导出视频』"之后跑，那一刻新标签页里
 * 没有任何 click 事件。Chromium 对"无手势下载"历来有策略（多次自动下载会被拦），
 * 设计上我只留了"按钮常驻"作兜底，从没观测过真实结果。**没观测过的兜底等于没有兜底。**
 *
 * 本用例回答的问题（只回答这些，不替别的浏览器背书）：
 *   ① Chromium 下，`?doc=…&export=1` 打开后**不点任何按钮**，能否等到 `download` 事件；
 *   ② 产物名是否仍是 `<总时长>ms-30fps.webm`（即 `exportVideo` 走完了整条路）；
 *   ③ 反过来，`?export=`（值空）**不会**自动下载——只认 `1` 不是嘴上说说。
 *
 * 不覆盖：Safari / Firefox 的自动下载策略；"同一次会话里连续导出多次"（Chromium 会在
 * 第 2 次之后弹权限）。这两条都属人工验收，写在这里防止后来的人以为已经验过。
 */
import { expect, test } from "@playwright/test";

import { PLAYER_URL } from "./env.ts";

const TOTAL_MS = 1000;

function encodeDoc(doc: unknown): string {
  return Buffer.from(JSON.stringify(doc), "utf8").toString("base64url");
}

function makeDoc(): unknown {
  return {
    version: 1,
    id: "exp08-mini",
    title: "EXP-08 无手势导出",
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
            text: "自动导出",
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

test.describe("EXP-08 无手势自动导出", () => {
  test.skip(({ browserName }) => browserName !== "chromium", "只验 Chromium：别的浏览器下载策略不同，不代为背书");

  test("?export=1 打开即下载（全程不点按钮）", async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    await page.goto(`${PLAYER_URL}/?doc=${DOC_PARAM}&export=1`);
    await expect(page.locator('[data-role="player-error"]')).toHaveCount(0);
    await expect(page.locator('[data-role="player-stage"]')).toBeVisible({ timeout: 20_000 });

    // 关键：这里**没有任何 click**。等得到 download = 浏览器接受了无手势下载。
    const download = await page.waitForEvent("download", { timeout: 150_000 });
    expect(download.suggestedFilename()).toContain(`${String(TOTAL_MS)}ms-30fps`);

    const file = testInfo.outputPath("exp08.webm");
    await download.saveAs(file);

    // 导出行是条件渲染的（`exportLine === ""` 时不挂 DOM），先断言"在"，再读文本
    await expect(page.locator('[data-role="player-export-line"]')).toHaveCount(1);
    const exportLine = (await page.locator('[data-role="player-export-line"]').textContent()) ?? "";
    expect(exportLine).toContain("dur=");
    expect(exportLine).not.toContain("导出失败");
  });

  test("?export=（空值）不会自动下载：只认 1", async ({ page }) => {
    test.setTimeout(60_000);
    await page.goto(`${PLAYER_URL}/?doc=${DOC_PARAM}&export=`);
    await expect(page.locator('[data-role="player-stage"]')).toBeVisible({ timeout: 20_000 });

    const download = await page
      .waitForEvent("download", { timeout: 6000 })
      .then(() => true)
      .catch(() => false);
    expect(download, "export= 空值不该触发导出").toBe(false);

    // 没导出就**没有**导出行：这个元素是条件渲染的，断言"不存在"而不是读空串——
    // 对不存在的 locator 调 textContent() 会等满 30 秒再超时，红得毫无信息量
    await expect(page.locator('[data-role="player-export-line"]')).toHaveCount(0);
  });
});
