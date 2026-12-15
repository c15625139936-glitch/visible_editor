/** T16-c4：锁定元素与对齐。`locked` 拦得住拖拽/缩放/旋转，但拦不住对齐——
 *  因为 `handleAlign` 的 targets 是 `selectedElements`，一个 `locked` 都没过滤。 */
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

// 与 79/80 同一份几何：a 极左、c 极右、b 居中。`.2×.1`，canvas 1280×720
function makeDoc(lockedId: string | null): unknown {
  const elements = [
    { id: "a", type: "shape", shape: "rect", timing: { start: 0, duration: 5000 }, transform: { x: 0.1, y: 0.2, width: 0.2, height: 0.1 } },
    { id: "b", type: "shape", shape: "rect", timing: { start: 0, duration: 5000 }, transform: { x: 0.45, y: 0.4, width: 0.2, height: 0.1 } },
    { id: "c", type: "shape", shape: "rect", timing: { start: 0, duration: 5000 }, transform: { x: 0.75, y: 0.7, width: 0.2, height: 0.1 } },
  ];
  return {
    version: 1,
    id: "doc-t16c4",
    title: "锁定对齐 e2e",
    canvas: { width: 1280, height: 720 },
    scenes: [
      {
        id: "scene-1",
        name: "锁定",
        duration: 5000,
        elements: elements.map((el) => (el.id === lockedId ? { ...el, locked: true } : el)),
      },
    ],
  };
}

function encodeDoc(doc: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(doc));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/u, "");
}

const docUrl = (lockedId: string | null): string => `/?doc=${encodeDoc(makeDoc(lockedId))}`;
const hit = (id: string): string => '[data-role="ui-element-hit"][data-element-id="' + id + '"]';
const role = (action: string): string => '[data-role="ui-align-' + action + '"]';
const IDS = ["a", "b", "c"] as const;

async function selectThree(page: Page, lockedId: string | null): Promise<void> {
  await page.goto(docUrl(lockedId));
  const a = page.locator(hit("a"));
  await expect(a).toBeVisible();
  await a.click();
  await page.keyboard.down("Shift");
  await page.locator(hit("b")).click();
  await page.locator(hit("c")).click();
  await page.keyboard.up("Shift");
  await expect(page.locator('[data-role="ui-multi-outline"]')).toHaveCount(2);
}

// 返回定长 record，不用 Record<string, …>：`noUncheckedIndexedAccess` 下索引签名
// 一律推成 `T | undefined`，`after.a.left` 会报 TS18048
async function measure(page: Page): Promise<Record<(typeof IDS)[number], ScreenRect>> {
  const a = await screenRect(page.locator(hit("a")));
  const b = await screenRect(page.locator(hit("b")));
  const c = await screenRect(page.locator(hit("c")));
  return { a, b, c };
}

test("锁定的 b 不参与位移：left 对齐只挪 a、c", async ({ page }) => {
  await selectThree(page, "b");
  const before = await measure(page);

  await page.locator(role("left")).click();
  await expect(page.locator('[data-role="ui-multi-outline"]')).toHaveCount(2);

  const after = await measure(page);
  console.log(`[T16c4] locked-b left: a=${after.a.left.toFixed(2)} b=${after.b.left.toFixed(2)} c=${after.c.left.toFixed(2)} | before b=${before.b.left.toFixed(2)}`);
  expect(Math.abs(after.a.left - before.a.left)).toBeLessThanOrEqual(1.5);
  expect(Math.abs(after.c.left - after.a.left)).toBeLessThanOrEqual(1.5);
  expect(Math.abs(after.b.left - before.b.left)).toBeLessThanOrEqual(1.5);
  expect(after.b.left - after.a.left).toBeGreaterThan(3);

  await page.keyboard.press("Control+z");
  const back = await measure(page);
  expect(Math.abs(back.c.left - before.c.left)).toBeLessThanOrEqual(1.5);
  expect(Math.abs(back.b.left - before.b.left)).toBeLessThanOrEqual(1.5);
});

test("锁定的 c 仍是 union 基准：right 对齐把 a、b 拉到 c 的右边缘", async ({ page }) => {
  await selectThree(page, "c");
  const before = await measure(page);

  await page.locator(role("right")).click();
  await expect(page.locator('[data-role="ui-multi-outline"]')).toHaveCount(2);

  const after = await measure(page);
  console.log(`[T16c4] locked-c right: a=${after.a.left.toFixed(2)} b=${after.b.left.toFixed(2)} c=${after.c.left.toFixed(2)}`);
  expect(Math.abs(after.c.left - before.c.left)).toBeLessThanOrEqual(1.5);
  expect(Math.abs(after.a.left - after.c.left)).toBeLessThanOrEqual(1.5);
  expect(Math.abs(after.b.left - after.c.left)).toBeLessThanOrEqual(1.5);

  await page.keyboard.press("Control+z");
  const back = await measure(page);
  for (const id of IDS) {
    expect(Math.abs(back[id]!.left - before[id]!.left)).toBeLessThanOrEqual(1.5);
  }
});
