/** T43-d 插入模板到当前作品：场景数 +1，撤回一步回到原样。
 *  判据用「左栏场景条目数」而非像素——插入的正确性就是「多了一个场景」。 */
import { expect, test } from "@playwright/test";

test("插入 tpl-outro：场景 2 → 3，一次 Cmd+Z 回到 2", async ({ page }) => {
  await page.goto("/");
  const items = page.locator('[data-role="editor-scene-item"]');
  await expect(items).toHaveCount(2);

  await page.locator('[data-role="new-doc"]').click();
  await page.locator('[data-role="template-insert"][data-template-insert-id="tpl-outro"]').click();
  await expect(page.locator('[data-role="template-gallery"]')).toHaveCount(0);

  await expect(items).toHaveCount(3);
  console.log(`[T43d] scenes 2 -> ${String(await items.count())}`);
  await expect(items.filter({ hasText: "片尾" })).toHaveCount(1);

  await page.keyboard.press("Control+z");
  await expect(items).toHaveCount(2);
  await expect(items.filter({ hasText: "片尾" })).toHaveCount(0);
});
