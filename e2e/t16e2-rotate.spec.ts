/** T16-g：把旋转柄从正上方拖到正右方（-90° → 0°），角度应钉在 90°。 */
import { expect, test, type Locator } from "@playwright/test";

interface ScreenRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

async function screenRect(locator: Locator): Promise<ScreenRect> {
  return await locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
  });
}

test("旋转柄拖到正右方：角度钉 90°，宽高互换且中心不跑", async ({ page }) => {
  await page.goto("/");
  const hit = page.locator('[data-role="ui-element-hit"][data-element-id="t1"]');
  await expect(hit).toBeVisible();
  await hit.click();
  const handle = page.locator('[data-role="ui-rotate-handle"]');
  await expect(handle).toBeVisible();
  await expect(page.locator('[data-role="ui-selection-handle"]')).toHaveCount(8);

  const before = await screenRect(hit);
  const box = await screenRect(page.locator('[data-role="ui-selection-box"]'));
  const gripRect = await screenRect(handle);
  const center = { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 };
  const grip = { x: (gripRect.left + gripRect.right) / 2, y: (gripRect.top + gripRect.bottom) / 2 };
  const radius = Math.hypot(grip.x - center.x, grip.y - center.y);
  console.log(
    `[T16g] before w=${before.width.toFixed(2)} h=${before.height.toFixed(2)} center=${center.x.toFixed(2)},${center.y.toFixed(2)} grip=${grip.x.toFixed(2)},${grip.y.toFixed(2)} r=${radius.toFixed(2)}`,
  );

  await page.mouse.move(grip.x, grip.y);
  await page.mouse.down();
  await page.mouse.move(center.x + radius, center.y, { steps: 12 });
  await page.mouse.up();
  await expect(page.locator('[data-role="ui-selection-handle"]')).toHaveCount(8);

  const after = await screenRect(hit);
  console.log(`[T16g] after w=${after.width.toFixed(2)} h=${after.height.toFixed(2)}`);
  expect(Math.abs(after.width - before.height)).toBeLessThanOrEqual(2);
  expect(Math.abs(after.height - before.width)).toBeLessThanOrEqual(2);
  expect(Math.abs((after.left + after.right) / 2 - center.x)).toBeLessThanOrEqual(2);
  expect(Math.abs((after.top + after.bottom) / 2 - center.y)).toBeLessThanOrEqual(2);
});
