/** T16-c 补遗：分布（n>=3）的 e2e。走 `?doc=` 自建 3 元素文档，不动 editor fixture——
 *  往 scene-1 加元素会压到 t15b-marquee 的框选带与既有坐标读数。 */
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

const RAW = {
  version: 1,
  id: "doc-t16c",
  title: "分布 e2e",
  canvas: { width: 1280, height: 720 },
  scenes: [
    {
      id: "scene-1",
      name: "分布",
      duration: 5000,
      elements: [
        { id: "a", type: "shape", shape: "rect", timing: { start: 0, duration: 5000 }, transform: { x: 0.1, y: 0.2, width: 0.2, height: 0.1 } },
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

const URL = `/?doc=${encodeDoc(RAW)}`;
const hit = (id: string): string => '[data-role="ui-element-hit"][data-element-id="' + id + '"]';
const role = (action: string): string => '[data-role="ui-align-' + action + '"]';

// 多选轮廓是 N-1 条：主选中不画轮廓，其余每个一条（3 选 -> 2 条）
async function selectThree(page: Page): Promise<void> {
  await page.goto(URL);
  const a = page.locator(hit("a"));
  await expect(a).toBeVisible();
  await a.click();
  await page.keyboard.down("Shift");
  await page.locator(hit("b")).click();
  await page.locator(hit("c")).click();
  await page.keyboard.up("Shift");
  await expect(page.locator('[data-role="ui-multi-outline"]')).toHaveCount(2);
  await expect(page.locator(role("distribute-x"))).toBeEnabled();
  await expect(page.locator(role("distribute-y"))).toBeEnabled();
}

test("横分布：首尾不动、两段间隙相等，一次 undo 全回", async ({ page }) => {
  await selectThree(page);
  const a = page.locator(hit("a"));
  const b = page.locator(hit("b"));
  const c = page.locator(hit("c"));
  const beforeA = await screenRect(a);
  const beforeB = await screenRect(b);
  const beforeC = await screenRect(c);

  await page.locator(role("distribute-x")).click();
  await expect(page.locator('[data-role="ui-multi-outline"]')).toHaveCount(2);

  const afterA = await screenRect(a);
  const afterB = await screenRect(b);
  const afterC = await screenRect(c);
  const gap1 = afterB.left - afterA.right;
  const gap2 = afterC.left - afterB.right;
  console.log(`[T16c] x gap1=${gap1.toFixed(2)} gap2=${gap2.toFixed(2)} b.left ${beforeB.left.toFixed(2)}->${afterB.left.toFixed(2)}`);
  expect(Math.abs(gap1 - gap2)).toBeLessThanOrEqual(1.5);
  expect(Math.abs(afterA.left - beforeA.left)).toBeLessThanOrEqual(1.5);
  expect(Math.abs(afterC.left - beforeC.left)).toBeLessThanOrEqual(1.5);
  expect(Math.abs(afterB.left - beforeB.left)).toBeGreaterThan(3);

  await page.keyboard.press("Control+z");
  const backB = await screenRect(b);
  console.log(`[T16c] x undo b.left=${backB.left.toFixed(2)}`);
  expect(Math.abs(backB.left - beforeB.left)).toBeLessThanOrEqual(1.5);
});

test("纵分布：首尾不动、两段间隙相等，一次 undo 全回", async ({ page }) => {
  await selectThree(page);
  const a = page.locator(hit("a"));
  const b = page.locator(hit("b"));
  const c = page.locator(hit("c"));
  const beforeA = await screenRect(a);
  const beforeB = await screenRect(b);
  const beforeC = await screenRect(c);

  await page.locator(role("distribute-y")).click();
  await expect(page.locator('[data-role="ui-multi-outline"]')).toHaveCount(2);

  const afterA = await screenRect(a);
  const afterB = await screenRect(b);
  const afterC = await screenRect(c);
  const gap1 = afterB.top - afterA.bottom;
  const gap2 = afterC.top - afterB.bottom;
  console.log(`[T16c] y gap1=${gap1.toFixed(2)} gap2=${gap2.toFixed(2)} b.top ${beforeB.top.toFixed(2)}->${afterB.top.toFixed(2)}`);
  expect(Math.abs(gap1 - gap2)).toBeLessThanOrEqual(1.5);
  expect(Math.abs(afterA.top - beforeA.top)).toBeLessThanOrEqual(1.5);
  expect(Math.abs(afterC.top - beforeC.top)).toBeLessThanOrEqual(1.5);
  expect(Math.abs(afterB.top - beforeB.top)).toBeGreaterThan(3);

  await page.keyboard.press("Control+z");
  const backB = await screenRect(b);
  console.log(`[T16c] y undo b.top=${backB.top.toFixed(2)}`);
  expect(Math.abs(backB.top - beforeB.top)).toBeLessThanOrEqual(1.5);
});
