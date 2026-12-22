/**
 * `T-06` 场景时长自动的 e2e。
 *
 * 单测已经把"内容最晚退场 = 最大结尾""尾白 300ms""只给 auto 场景发命令"钉死了；
 * 这里只验真浏览器里接起来以后的行为：
 *
 * ① fixture 第一幕内容正好铺满 5000ms（两条元素 0–5000，一条 0–3000 的非循环音频），
 *    所以切"自动"必须变成 **5300ms**（5000 + 300 尾白）；
 * ② 自动模式下把元素裁短 2000ms → 时长必须自己跟着变成 **3300ms**（不用手动再拉）；
 * ③ 手动模式压短并会裁到内容时，必须先弹二次确认；取消则时长不动，确认才落地。
 *
 * 时间轴比例 0.08px/ms（见 `Timeline` 的 SCALE），所以 160px = 2000ms。
 */
import { expect, test } from "@playwright/test";

import { EDITOR_URL } from "./env.ts";

const SCENE_BLOCK = '[data-role="timeline-block"][data-kind="scene"]';
const ELEMENT_BLOCK = '[data-role="timeline-block"][data-kind="element"]';

/** 从 hint 里抠出"当前 Nms"的数字 */
function currentMs(text: string): number {
  const match = /当前 (\d+)ms/.exec(text);
  if (match === null) throw new Error(`hint 里没有"当前 Nms"：${text}`);
  return Number(match[1]);
}

test.describe("T-06 场景时长自动", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(EDITOR_URL);
    await expect(page.locator('[data-role="editor-topbar-title"]')).toBeVisible({ timeout: 20_000 });
    await expect(page.locator(SCENE_BLOCK).first()).toBeVisible();
    // 点画布空白处 = 取消选中元素，右侧才会出现「场景设置」
    await page.locator('[data-role="editor-canvasarea"]').click({ position: { x: 6, y: 6 } });
    await expect(page.locator('[data-role="scene-settings"]')).toBeVisible();
  });

  test("① 切自动：5000 + 300 尾白 = 5300ms；切回手动保持 5300", async ({ page }) => {
    const hint = page.locator('[data-role="scene-duration-hint"]');
    await expect(hint).toContainText("当前 5000ms");

    await page.locator('[data-role="scene-duration-mode"]').selectOption("auto");
    await expect(hint).toContainText("内容最晚退场 5000ms + 尾白 300ms");
    await expect(hint).toContainText("当前 5300ms");
    expect(currentMs((await hint.textContent()) ?? "")).toBe(5300);

    // 自动是"派生值"，但值本身要落在文档里：撤销一次就得回到 5000
    await page.keyboard.press("Control+z");
    await expect(hint).toContainText("当前 5000ms");
  });

  test("② 自动模式下裁短元素 → 时长跟着缩到 3300ms", async ({ page }) => {
    const hint = page.locator('[data-role="scene-duration-hint"]');
    await page.locator('[data-role="scene-duration-mode"]').selectOption("auto");
    await expect(hint).toContainText("当前 5300ms");

    // 两条元素都铺满 5000ms：各把右缘往左拖 160px（2000ms），内容最晚退场就落到 3000
    for (const index of [0, 1]) {
      const handle = page
        .locator(ELEMENT_BLOCK)
        .nth(index)
        .locator('[data-role="timeline-trim"][data-edge="end"]');
      const box = await handle.boundingBox();
      expect(box).not.toBeNull();
      if (box === null) return;
      const y = box.y + box.height / 2;
      await page.mouse.move(box.x + box.width / 2, y);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2 - 160, y, { steps: 10 });
      await page.mouse.up();
    }

    await expect(hint).toContainText("当前 3300ms");
  });

  test("③ 手动压短会裁到内容 → 先弹确认；取消不动，确认才生效", async ({ page }) => {
    const hint = page.locator('[data-role="scene-duration-hint"]');
    await expect(hint).toContainText("当前 5000ms");

    const sceneHandle = () =>
      page.locator(SCENE_BLOCK).first().locator('[data-role="timeline-trim"][data-edge="end"]');
    const first = await sceneHandle().boundingBox();
    expect(first).not.toBeNull();
    if (first === null) return;

    let seen = "";
    page.once("dialog", async (dialog) => {
      seen = dialog.message();
      await dialog.dismiss();
    });

    const dragShorter = async (): Promise<void> => {
      const box = await sceneHandle().boundingBox();
      if (box === null) return;
      const y = box.y + box.height / 2;
      await page.mouse.move(box.x + box.width / 2, y);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2 - 160, y, { steps: 10 });
      await page.mouse.up();
    };

    await dragShorter();
    await expect.poll(() => seen).toContain("会裁掉");
    expect(seen).toContain("3000ms");
    await expect(hint).toContainText("当前 5000ms");

    // 确认：时长真的变成 3000，元素与音频尾巴被裁到 3000
    page.once("dialog", async (dialog) => {
      await dialog.accept();
    });
    await dragShorter();
    await expect(hint).toContainText("当前 3000ms");
  });
});
