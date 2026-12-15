/** T16-c5：分布方向上的 locked。T16-c4 修的是对齐，`movable` 过滤对分布同样生效，
 *  但没有任何用例钉住它 —— 同一个过滤器的第二个入口。
 *  锁 a（极左/极上）：它既是 first 基准也不该被挪，b 被拉到等间隙位、c 作为 last 不动。 */
import { expect, test, type Locator, type Page } from "@playwright/test";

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

// 与 79/80/81 同一份几何，只把 a 锁上
const RAW = {
  version: 1,
  id: "doc-t16c5",
  title: "分布锁定 e2e",
  canvas: { width: 1280, height: 720 },
  scenes: [
    {
      id: "scene-1",
      name: "分布锁定",
      duration: 5000,
      elements: [
        { id: "a", type: "shape", shape: "rect", locked: true, timing: { start: 0, duration: 5000 }, transform: { x: 0.1, y: 0.2, width: 0.2, height: 0.1 } },
        { id: "b", type: "shape", shape: "rect", timing: { start: 0, duration: 5000 }, transform: { x: 0.45, y: 0.4, width: 0.2, height: 0.1 } },
        { id: "c", type: "shape", shape: "rect", timing: { start: 0, duration: 5000 }, transform: { x: 0.75, y: 0.7, width: 0.2, height: 0.1 } },
      ],
    },
  ],
};

function encodeDoc(doc: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(doc));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/u, "");
}

const DOC_URL = `/?doc=${encodeDoc(RAW)}`;
const hit = (id: string): string => '[data-role="ui-element-hit"][data-element-id="' + id + '"]';
const role = (action: string): string => '[data-role="ui-align-' + action + '"]';
const IDS = ["a", "b", "c"] as const;

async function selectThree(page: Page): Promise<void> {
  await page.goto(DOC_URL);
  const a = page.locator(hit("a"));
  await expect(a).toBeVisible();
  await a.click();
  await page.keyboard.down("Shift");
  await page.locator(hit("b")).click();
  await page.locator(hit("c")).click();
  await page.keyboard.up("Shift");
  await expect(page.locator('[data-role="ui-multi-outline"]')).toHaveCount(2);
  await expect(page.locator(role("distribute-x"))).toBeEnabled();
}

async function measure(page: Page): Promise<Record<(typeof IDS)[number], ScreenRect>> {
  const a = await screenRect(page.locator(hit("a")));
  const b = await screenRect(page.locator(hit("b")));
  const c = await screenRect(page.locator(hit("c")));
  return { a, b, c };
}

test("锁定的 a 当基准：横分布把 b 拉到等间隙位，a、c 都不动", async ({ page }) => {
  await selectThree(page);
  const before = await measure(page);

  await page.locator(role("distribute-x")).click();
  await expect(page.locator('[data-role="ui-multi-outline"]')).toHaveCount(2);

  const after = await measure(page);
  const gap1 = after.b.left - after.a.right;
  const gap2 = after.c.left - after.b.right;
  console.log(`[T16c5] x gap1=${gap1.toFixed(2)} gap2=${gap2.toFixed(2)} b.left ${before.b.left.toFixed(2)}->${after.b.left.toFixed(2)}`);
  expect(Math.abs(after.a.left - before.a.left)).toBeLessThanOrEqual(1.5);
  expect(Math.abs(after.c.left - before.c.left)).toBeLessThanOrEqual(1.5);
  expect(Math.abs(after.b.left - before.b.left)).toBeGreaterThan(3);
  expect(Math.abs(gap1 - gap2)).toBeLessThanOrEqual(1.5);

  await page.keyboard.press("Control+z");
  expect(Math.abs((await measure(page)).b.left - before.b.left)).toBeLessThanOrEqual(1.5);
});

test("锁定的 a 当基准：纵分布同样只挪 b", async ({ page }) => {
  await selectThree(page);
  const before = await measure(page);

  await page.locator(role("distribute-y")).click();
  await expect(page.locator('[data-role="ui-multi-outline"]')).toHaveCount(2);

  const after = await measure(page);
  const gap1 = after.b.top - after.a.bottom;
  const gap2 = after.c.top - after.b.bottom;
  console.log(`[T16c5] y gap1=${gap1.toFixed(2)} gap2=${gap2.toFixed(2)} b.top ${before.b.top.toFixed(2)}->${after.b.top.toFixed(2)}`);
  expect(Math.abs(after.a.top - before.a.top)).toBeLessThanOrEqual(1.5);
  expect(Math.abs(after.c.top - before.c.top)).toBeLessThanOrEqual(1.5);
  expect(Math.abs(after.b.top - before.b.top)).toBeGreaterThan(3);
  expect(Math.abs(gap1 - gap2)).toBeLessThanOrEqual(1.5);

  await page.keyboard.press("Control+z");
  expect(Math.abs((await measure(page)).b.top - before.b.top)).toBeLessThanOrEqual(1.5);
});
