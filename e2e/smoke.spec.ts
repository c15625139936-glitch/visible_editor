import { expect, test } from "@playwright/test";

test("编辑页骨架就绪，doc-source 标记指向 fixture", async ({ page }) => {
  await page.goto("/");

  await expect(page.locator('[data-role="editor-shell"]')).toBeVisible();
  await expect(page.locator('[data-role="doc-source"]')).toContainText("doc-source=fixture");

  // 五区在：场景列表两项、画布区、检查器、时间轴
  await expect(page.locator('[data-role="editor-scene-item"]')).toHaveCount(2);
  await expect(page.locator('[data-role="editor-canvasarea"]')).toHaveCount(1);
  await expect(page.locator('[data-role="editor-inspectorpanel"]')).toHaveCount(1);
  await expect(page.locator('[data-role="editor-timelinebar"]')).toHaveCount(1);
});
