/** T43-b 新建作品：模板即起点。
 *  两件判据：①新建后徽标如实说 template；②历史确实是空的——Control+z 撤不掉模板，
 *  但一次真实拖动之后 Control+z 能撤回来（证明撤销链路本身没被冻住，不是假绿）。 */
import { expect, test } from "@playwright/test";

test("新建 → 选一套模板 → 画布换成模板内容，历史为空", async ({ page }) => {
  await page.goto("/");
  await page.locator('[data-role="new-doc"]').click();
  await expect(page.locator('[data-role="template-gallery"]')).toBeVisible();
  expect(await page.locator('[data-role="template-card"]').count()).toBe(6);

  await page.locator('[data-template-id="tpl-outro"]').click();
  await expect(page.locator('[data-role="template-gallery"]')).toHaveCount(0);

  await expect(page.getByText("谢谢观看")).toBeVisible();
  await expect(page.locator('[data-role="doc-source"]')).toHaveAttribute("data-source", "template");

  await page.keyboard.press("Control+z");
  await expect(page.getByText("谢谢观看")).toBeVisible();

  const hit = page.locator('[data-role="ui-element-hit"][data-element-id="outro-title"]');
  const start = await hit.boundingBox();
  if (start === null) throw new Error("拿不到 outro-title 的外框");
  const cx = start.x + start.width / 2;
  const cy = start.y + start.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 40, cy, { steps: 4 });
  await page.mouse.up();
  const moved = (await hit.boundingBox())?.x ?? 0;
  console.log(`[T43b] drag ${start.x.toFixed(2)} -> ${moved.toFixed(2)}`);
  expect(Math.abs(moved - start.x)).toBeGreaterThan(20);

  await page.keyboard.press("Control+z");
  const undone = (await hit.boundingBox())?.x ?? 0;
  console.log(`[T43b] undo ${moved.toFixed(2)} -> ${undone.toFixed(2)}（原 ${start.x.toFixed(2)}）`);
  expect(Math.abs(undone - start.x)).toBeLessThanOrEqual(1.5);
});
