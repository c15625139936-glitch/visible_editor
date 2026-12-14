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

function log(tag: string, rect: ScreenRect): void {
  console.log(
    `[T24a] ${tag} left=${rect.left.toFixed(2)} top=${rect.top.toFixed(2)} right=${rect.right.toFixed(2)} bottom=${rect.bottom.toFixed(2)} w=${rect.width.toFixed(2)} h=${rect.height.toFixed(2)}`,
  );
}

test("拖右下角放大、拖左上角保对边，尺寸落到元素上", async ({ page }) => {
  await page.goto("/");
  const hit = page.locator('[data-role="ui-element-hit"]').first();
  await expect(hit).toBeVisible();
  await hit.click();
  await expect(page.locator('[data-role="ui-selection-handle"]')).toHaveCount(8);

  const before = await screenRect(hit);
  const frame = await screenRect(page.locator('[data-role="ui-selection-box"]'));
  log("before", before);
  log("frame", frame);

  await page.mouse.move(frame.right, frame.bottom);
  await page.mouse.down();
  await page.mouse.move(frame.right + 48, frame.bottom + 32, { steps: 8 });
  await page.mouse.up();

  const grown = await screenRect(hit);
  log("grown", grown);
  expect(Math.abs(grown.left - before.left)).toBeLessThanOrEqual(1);
  expect(Math.abs(grown.top - before.top)).toBeLessThanOrEqual(1);
  expect(grown.width).toBeGreaterThan(before.width + 20);
  expect(grown.height).toBeGreaterThan(before.height + 10);

  const frame2 = await screenRect(page.locator('[data-role="ui-selection-box"]'));
  log("frame2", frame2);

  await page.mouse.move(frame2.left, frame2.top);
  await page.mouse.down();
  await page.mouse.move(frame2.left + 40, frame2.top + 24, { steps: 8 });
  await page.mouse.up();

  const shrunk = await screenRect(hit);
  log("shrunk", shrunk);
  expect(Math.abs(shrunk.right - frame2.right)).toBeLessThanOrEqual(1);
  expect(Math.abs(shrunk.bottom - frame2.bottom)).toBeLessThanOrEqual(1);
  expect(shrunk.width).toBeLessThan(grown.width);
});
