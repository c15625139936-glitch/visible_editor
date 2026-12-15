/** T16-h：顶栏对齐 / 分布按钮的护栏 + 「一次 undo 撤整组」的行为。 */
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
const ALIGN = ["left", "hcenter", "right", "top", "vcenter", "bottom"] as const;
const DISTRIBUTE = ["distribute-x", "distribute-y"] as const;
const ALL = [...ALIGN, ...DISTRIBUTE];

const role = (action: string): string => '[data-role="ui-align-' + action + '"]';

test("护栏：0 个 / 1 个选中全禁用，2 个选中才放开对齐 6 个", async ({ page }) => {
  await page.goto("/");
  for (const action of ALL) await expect(page.locator(role(action))).toBeDisabled();

  await page.locator(T1).click();
  await expect(page.locator('[data-role="ui-selection-handle"]')).toHaveCount(8);
  for (const action of ALL) await expect(page.locator(role(action))).toBeDisabled();

  await page.keyboard.down("Shift");
  await page.locator(S1).click();
  await page.keyboard.up("Shift");
  await expect(page.locator('[data-role="ui-multi-outline"]')).toHaveCount(1);

  for (const action of ALIGN) await expect(page.locator(role(action))).toBeEnabled();
  for (const action of DISTRIBUTE) await expect(page.locator(role(action))).toBeDisabled();
});

test("左对齐：两个元素左边缘齐平，一次 undo 同时还原", async ({ page }) => {
  await page.goto("/");
  const t1 = page.locator(T1);
  const s1 = page.locator(S1);
  await expect(t1).toBeVisible();
  await expect(s1).toBeVisible();
  await t1.click();
  await page.keyboard.down("Shift");
  await s1.click();
  await page.keyboard.up("Shift");
  await expect(page.locator('[data-role="ui-multi-outline"]')).toHaveCount(1);

  const beforeT1 = await screenRect(t1);
  const beforeS1 = await screenRect(s1);
  console.log(
    `[T16h] before t1.left=${beforeT1.left.toFixed(2)} s1.left=${beforeS1.left.toFixed(2)} gap=${(beforeS1.left - beforeT1.left).toFixed(2)}`,
  );

  await page.locator(role("left")).click();
  await expect(page.locator('[data-role="ui-multi-outline"]')).toHaveCount(1);

  const afterT1 = await screenRect(t1);
  const afterS1 = await screenRect(s1);
  console.log(`[T16h] after t1.left=${afterT1.left.toFixed(2)} s1.left=${afterS1.left.toFixed(2)}`);
  expect(Math.abs(afterT1.left - beforeT1.left)).toBeLessThanOrEqual(1.5);
  expect(Math.abs(afterS1.left - afterT1.left)).toBeLessThanOrEqual(1.5);

  await page.keyboard.press("Control+z");
  const backT1 = await screenRect(t1);
  const backS1 = await screenRect(s1);
  console.log(`[T16h] undo t1.left=${backT1.left.toFixed(2)} s1.left=${backS1.left.toFixed(2)}`);
  expect(Math.abs(backT1.left - beforeT1.left)).toBeLessThanOrEqual(1.5);
  expect(Math.abs(backS1.left - beforeS1.left)).toBeLessThanOrEqual(1.5);
});
