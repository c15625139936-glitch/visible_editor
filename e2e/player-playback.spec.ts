/**
 * T39 刀2-b1：播放页三条主流程（PLY-01/02/03）。
 * 文档在用例内构造并 base64url 编码进 ?doc=，不另存 fixture 文件——
 * 播放页只认 URL 带来的文档，测试也不该给它第二份。
 * 三条都按当前产品实际可测范围断言，降级项写在每个 test 的标题与注释里。
 */
import { expect, test } from "@playwright/test";
import { PLAYER_URL } from "./env.ts";

const THREE_SCENES_DOC = {
  version: 1,
  id: "e2e-three",
  title: "E2E 三场景",
  canvas: { width: 1280, height: 720, background: "#FFFFFF", fps: 30 },
  scenes: [
    { id: "s1", name: "S1", duration: 500, background: "#FFFFFF" },
    { id: "s2", name: "S2", duration: 500, background: "#EEEEFF" },
    { id: "s3", name: "S3", duration: 500, background: "#EEFFEE" },
  ],
};

const DOC_PARAM = Buffer.from(JSON.stringify(THREE_SCENES_DOC), "utf8").toString("base64url");

function playerUrl(extra = ""): string {
  return `${PLAYER_URL}/?doc=${DOC_PARAM}${extra}`;
}

test.describe("播放页主流程（T39-b1）", () => {
  test("PLY-01 演示模式逐页前进/后退，页序号随之变化（降级：方向键与页内动画未实现，改点按钮）", async ({ page }) => {
    await page.goto(playerUrl());
    await expect(page.locator('[data-role="player-stats"]')).toContainText("scene=1/3");

    await page.locator('[data-role="player-next"]').click();
    await expect(page.locator('[data-role="player-stats"]')).toContainText("scene=2/3");

    await page.locator('[data-role="player-prev"]').click();
    await expect(page.locator('[data-role="player-stats"]')).toContainText("scene=1/3");
  });

  test("PLY-02 末页再点 next 不回绕到首页（降级：已结束视觉提示未实现）", async ({ page }) => {
    await page.goto(playerUrl("&t=1000"));
    await expect(page.locator('[data-role="player-stats"]')).toContainText("scene=3/3");

    await page.locator('[data-role="player-next"]').click();
    await expect(page.locator('[data-role="player-stats"]')).toContainText("scene=3/3");
  });

  test("PLY-03 影片模式连续播放到末尾自停，t 停在 totalMs-1（降级：转场效果未实现）", async ({ page }) => {
    await page.goto(playerUrl());
    await page.locator('[data-role="player-mode-film"]').click();
    await page.locator('[data-role="player-play"]').click();

    await expect(page.locator('[data-role="player-stats"]')).toContainText("playing=1");
    await expect(page.locator('[data-role="player-stats"]')).toContainText("playing=0", { timeout: 15_000 });

    const stats = await page.locator('[data-role="player-stats"]').textContent();
    expect(stats).toContain("t=1499");
    expect(stats).toContain("scene=3/3");
  });
});
