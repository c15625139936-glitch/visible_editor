/** T26-c2 对齐/分布的空撤销点。
 *  主案：三元素已左对齐后再点一次「左对齐」应是零命令——若压了空历史，一次 Cmd+Z
 *  会「撤销了但没有变化」，断言就抓得住。另钉两条既有语义：锁中间元素做分布=零位移；
 *  4 元素分布两个中间同时动。 */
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

interface ShapeSpec {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly locked?: boolean;
}

function docOf(docId: string, shapes: readonly ShapeSpec[]) {
  return {
    version: 1,
    id: docId,
    title: "对齐空撤销点 e2e",
    canvas: { width: 1280, height: 720 },
    scenes: [
      {
        id: "scene-1",
        name: "对齐",
        duration: 5000,
        elements: shapes.map((spec) => ({
          id: spec.id,
          type: "shape",
          shape: "rect",
          ...(spec.locked === true ? { locked: true } : {}),
          timing: { start: 0, duration: 5000 },
          transform: { x: spec.x, y: spec.y, width: 0.2, height: 0.1 },
        })),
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

const hit = (id: string): string => '[data-role="ui-element-hit"][data-element-id="' + id + '"]';
const role = (action: string): string => '[data-role="ui-align-' + action + '"]';
const OUTLINE = '[data-role="ui-multi-outline"]';

const THREE_DOC = docOf("doc-t16c6a", [
  { id: "a", x: 0.1, y: 0.2 },
  { id: "b", x: 0.45, y: 0.4 },
  { id: "c", x: 0.75, y: 0.7 },
]);
const LOCKED_MID_DOC = docOf("doc-t16c6b", [
  { id: "a", x: 0.1, y: 0.2 },
  { id: "b", x: 0.45, y: 0.4, locked: true },
  { id: "c", x: 0.75, y: 0.7 },
]);
const FOUR_DOC = docOf("doc-t16c6c", [
  { id: "a", x: 0.06, y: 0.2 },
  { id: "b", x: 0.3, y: 0.2 },
  { id: "c", x: 0.45, y: 0.2 },
  { id: "d", x: 0.8, y: 0.2 },
]);

async function openAndSelect(page: Page, doc: unknown, ids: readonly string[]): Promise<void> {
  await page.goto(`/?doc=${encodeDoc(doc)}`);
  await expect(page.locator(hit(ids[0] ?? ""))).toBeVisible();
  await page.locator(hit(ids[0] ?? "")).click();
  await page.keyboard.down("Shift");
  for (const id of ids.slice(1)) await page.locator(hit(id)).click();
  await page.keyboard.up("Shift");
  await expect(page.locator(OUTLINE)).toHaveCount(ids.length - 1);
}

const T3 = ["a", "b", "c"] as const;
type Id3 = (typeof T3)[number];

async function measure3(page: Page): Promise<Record<Id3, ScreenRect>> {
  return {
    a: await screenRect(page.locator(hit("a"))),
    b: await screenRect(page.locator(hit("b"))),
    c: await screenRect(page.locator(hit("c"))),
  };
}

test("重复点左对齐：第二次是零命令，一次 Cmd+Z 就回到未对齐", async ({ page }) => {
  await openAndSelect(page, THREE_DOC, T3);
  const before = await measure3(page);

  await page.locator(role("left")).click();
  await expect(page.locator(OUTLINE)).toHaveCount(2);
  const aligned = await measure3(page);
  console.log(`[T16c6] left a=${aligned.a.left.toFixed(2)} b=${aligned.b.left.toFixed(2)} c=${aligned.c.left.toFixed(2)}`);
  expect(Math.abs(aligned.b.left - aligned.a.left)).toBeLessThanOrEqual(1.5);
  expect(Math.abs(aligned.c.left - aligned.a.left)).toBeLessThanOrEqual(1.5);
  expect(Math.abs(aligned.b.left - before.b.left)).toBeGreaterThan(3);

  await page.locator(role("left")).click();
  await expect(page.locator(OUTLINE)).toHaveCount(2);

  await page.keyboard.press("Control+z");
  const undone = await measure3(page);
  console.log(`[T16c6] undo b.left ${aligned.b.left.toFixed(2)}->${undone.b.left.toFixed(2)}（原 ${before.b.left.toFixed(2)}）`);
  expect(Math.abs(undone.b.left - before.b.left)).toBeLessThanOrEqual(1.5);
  expect(Math.abs(undone.c.left - before.c.left)).toBeLessThanOrEqual(1.5);
});

test("锁中间元素做横分布：三元素零位移（锁定仍作基准）", async ({ page }) => {
  await openAndSelect(page, LOCKED_MID_DOC, T3);
  const before = await measure3(page);

  await page.locator(role("distribute-x")).click();
  await expect(page.locator(OUTLINE)).toHaveCount(2);
  const after = await measure3(page);
  console.log(`[T16c6] locked-mid a=${after.a.left.toFixed(2)} b=${after.b.left.toFixed(2)} c=${after.c.left.toFixed(2)}`);
  for (const id of T3) expect(Math.abs(after[id].left - before[id].left)).toBeLessThanOrEqual(1.5);
});

test("4 元素横分布：首尾不动，两个中间同时动，三条间隙相等", async ({ page }) => {
  await openAndSelect(page, FOUR_DOC, ["a", "b", "c", "d"]);
  const before = await measure3(page);

  await page.locator(role("distribute-x")).click();
  await expect(page.locator(OUTLINE)).toHaveCount(3);
  const after = await measure3(page);
  const dLeft = (await screenRect(page.locator(hit("d")))).left;
  const dLeftBefore = (await screenRect(page.locator(hit("d")))).left;
  const gap1 = after.b.left - after.a.right;
  const gap2 = after.c.left - after.b.right;
  const gap3 = dLeft - after.c.right;
  console.log(`[T16c6] four gaps=${gap1.toFixed(2)}/${gap2.toFixed(2)}/${gap3.toFixed(2)} b ${before.b.left.toFixed(2)}->${after.b.left.toFixed(2)} c ${before.c.left.toFixed(2)}->${after.c.left.toFixed(2)}`);
  expect(Math.abs(after.a.left - before.a.left)).toBeLessThanOrEqual(1.5);
  expect(dLeftBefore).toBeLessThanOrEqual(dLeft + 1.5);
  expect(Math.abs(after.b.left - before.b.left)).toBeGreaterThan(3);
  expect(Math.abs(after.c.left - before.c.left)).toBeGreaterThan(3);
  expect(Math.abs(gap1 - gap2)).toBeLessThanOrEqual(1.5);
  expect(Math.abs(gap2 - gap3)).toBeLessThanOrEqual(1.5);
});
