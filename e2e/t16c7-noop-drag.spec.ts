/** T26-c3 空拖动不压栈：拖起再原地松手不是一次编辑。
 *  判据不是「松手后画面没变」（修前修后都不变，那是假绿），而是
 *  「一次 Cmd+Z 撤销的是上一个真实拖动」——若空拖压了栈，第一下只会撤销那格空步。 */
import { expect, test } from "@playwright/test";

const hit = (id: string): string => '[data-role="ui-element-hit"][data-element-id="' + id + '"]';

test("空拖不压栈：一次 Cmd+Z 撤销的是上一个真实拖动", async ({ page }) => {
  await page.goto("/");
  const element = page.locator(hit("t1"));
  await expect(element).toBeVisible();
  await element.click();

  const start = await element.boundingBox();
  if (start === null) throw new Error("拿不到 t1 的外框");
  const cx = start.x + start.width / 2;
  const cy = start.y + start.height / 2;

  // 一次真实拖动 +40px（吸附可能改写落点，只要求明显位移）
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 40, cy, { steps: 4 });
  await page.mouse.up();
  const moved = (await page.locator(hit("t1")).boundingBox())?.x ?? 0;
  console.log(`[T16c7] drag ${start.x.toFixed(2)} -> ${moved.toFixed(2)}`);
  expect(Math.abs(moved - start.x)).toBeGreaterThan(20);

  // 空拖：按下即松手，位移为 0
  await page.mouse.move(moved + 10, cy);
  await page.mouse.down();
  await page.mouse.move(moved + 10, cy);
  await page.mouse.up();

  await page.keyboard.press("Control+z");
  const undone = (await page.locator(hit("t1")).boundingBox())?.x ?? 0;
  console.log(`[T16c7] undo ${moved.toFixed(2)} -> ${undone.toFixed(2)}（原 ${start.x.toFixed(2)}）`);
  expect(Math.abs(undone - start.x)).toBeLessThanOrEqual(1.5);
});
