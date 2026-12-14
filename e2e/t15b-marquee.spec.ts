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

const T1 = '[data-role="ui-element-hit"][data-element-id="t1"]';
const S1 = '[data-role="ui-element-hit"][data-element-id="s1"]';

test("框选圈住两个元素：轮廓 N-1，主选中取末位", async ({ page }) => {
  await page.goto("/");
  const t1 = page.locator(T1);
  const s1 = page.locator(S1);
  await expect(t1).toBeVisible();
  await expect(s1).toBeVisible();
  const a = await screenRect(t1);
  const b = await screenRect(s1);

  const startX = a.left - 8;
  const startY = a.top - 8;
  const endX = Math.max(a.right, b.right) + 8;
  const endY = b.top + 8;

  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(endX, endY, { steps: 12 });
  await expect(page.locator('[data-role="ui-select-marquee"]')).toHaveCount(1);
  await page.mouse.up();

  await expect(page.locator('[data-role="ui-select-marquee"]')).toHaveCount(0);
  await expect(page.locator('[data-role="ui-multi-outline"]')).toHaveCount(1);
  await expect(page.locator('[data-role="ui-selection-handle"]')).toHaveCount(8);

  const box = await screenRect(page.locator('[data-role="ui-selection-box"]'));
  expect(Math.abs(box.left - b.left)).toBeLessThanOrEqual(1.5);
  expect(Math.abs(box.top - b.top)).toBeLessThanOrEqual(1.5);
});

test("Shift 点选只切集合：加选再减选", async ({ page }) => {
  await page.goto("/");
  const t1 = page.locator(T1);
  const s1 = page.locator(S1);
  await t1.click();
  await expect(page.locator('[data-role="ui-selection-handle"]')).toHaveCount(8);
  await expect(page.locator('[data-role="ui-multi-outline"]')).toHaveCount(0);

  await page.keyboard.down("Shift");
  await s1.click();
  await page.keyboard.up("Shift");
  await expect(page.locator('[data-role="ui-multi-outline"]')).toHaveCount(1);

  await page.keyboard.down("Shift");
  await s1.click();
  await page.keyboard.up("Shift");
  await expect(page.locator('[data-role="ui-multi-outline"]')).toHaveCount(0);

  const box = await screenRect(page.locator('[data-role="ui-selection-box"]'));
  const a = await screenRect(t1);
  expect(Math.abs(box.left - a.left)).toBeLessThanOrEqual(1.5);
});

test("点空白清空选中，且不留下虚框", async ({ page }) => {
  await page.goto("/");
  const t1 = page.locator(T1);
  await t1.click();
  await expect(page.locator('[data-role="ui-selection-box"]')).toHaveCount(1);

  const a = await screenRect(t1);
  const cx = a.left - 24;
  const cy = a.top - 24;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 1, cy + 1);
  await page.mouse.up();

  await expect(page.locator('[data-role="ui-select-marquee"]')).toHaveCount(0);
  await expect(page.locator('[data-role="ui-selection-box"]')).toHaveCount(0);
  await expect(page.locator('[data-role="ui-multi-outline"]')).toHaveCount(0);
});
