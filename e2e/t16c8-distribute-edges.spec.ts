/** T16-c5 遗留两条：① 锁 last（c）——跨度和间隙仍按含锁定元素的三元素算；
 *  ② 5 元素且首尾都锁——中间三块必须同时挪到等间隙（现有用例可动元素只有 1 个，
 *  区分不了「只挪中间第一个」与「全部中间的都挪」）。 */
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

function encodeDoc(doc: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(doc));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/u, "");
}

const hit = (id: string): string => '[data-role="ui-element-hit"][data-element-id="' + id + '"]';
const role = (action: string): string => '[data-role="ui-align-' + action + '"]';

const el = (id: string, x: number, y: number, width: number, locked: boolean) => ({
  id,
  type: "shape",
  shape: "rect",
  ...(locked ? { locked: true } : {}),
  timing: { start: 0, duration: 5000 },
  transform: { x, y, width, height: 0.1 },
});

// 三元素、锁 last（c）：与 t16c5 同一份几何，只是被锁的那一端换到右边
const RAW_LAST = {
  version: 1,
  id: "doc-t16c8-last",
  title: "分布锁 last e2e",
  canvas: { width: 1280, height: 720 },
  scenes: [
    {
      id: "scene-1",
      name: "锁 last",
      duration: 5000,
      elements: [
        el("a", 0.1, 0.2, 0.2, false),
        el("b", 0.45, 0.4, 0.2, false),
        el("c", 0.75, 0.7, 0.2, true),
      ],
    },
  ],
};

// 五元素、首尾都锁：中间三块 b/c/d 都应被挪到等间隙
const RAW_FIVE = {
  version: 1,
  id: "doc-t16c8-five",
  title: "五元素分布 e2e",
  canvas: { width: 1280, height: 720 },
  scenes: [
    {
      id: "scene-1",
      name: "五元素",
      duration: 5000,
      elements: [
        el("a", 0.05, 0.2, 0.1, true),
        el("b", 0.2, 0.3, 0.1, false),
        el("c", 0.45, 0.25, 0.1, false),
        el("d", 0.6, 0.35, 0.1, false),
        el("e", 0.9, 0.4, 0.1, true),
      ],
    },
  ],
};

async function selectAll(page: Page, doc: unknown, ids: readonly string[]): Promise<void> {
  await page.goto(`/?doc=${encodeDoc(doc)}`);
  const first = page.locator(hit(ids[0]!));
  await expect(first).toBeVisible();
  await first.click();
  await page.keyboard.down("Shift");
  for (const id of ids.slice(1)) await page.locator(hit(id)).click();
  await page.keyboard.up("Shift");
  await expect(page.locator('[data-role="ui-multi-outline"]')).toHaveCount(ids.length - 1);
  await expect(page.locator(role("distribute-x"))).toBeEnabled();
}

function gapsOf(rects: readonly ScreenRect[]): number[] {
  return rects.slice(1).map((rect, index) => rect.left - rects[index]!.right);
}

test("锁 last：跨度和间隙仍按含 c 的三元素算，只挪 b", async ({ page }) => {
  const ids = ["a", "b", "c"] as const;
  await selectAll(page, RAW_LAST, ids);
  const before = { a: await screenRect(page.locator(hit("a"))), b: await screenRect(page.locator(hit("b"))), c: await screenRect(page.locator(hit("c"))) };

  await page.locator(role("distribute-x")).click();
  await expect(page.locator('[data-role="ui-multi-outline"]')).toHaveCount(2);

  const after = { a: await screenRect(page.locator(hit("a"))), b: await screenRect(page.locator(hit("b"))), c: await screenRect(page.locator(hit("c"))) };
  const gaps = gapsOf([after.a, after.b, after.c]);
  console.log(`[T16c8] last: b.left ${before.b.left.toFixed(2)}->${after.b.left.toFixed(2)} gaps=${gaps.map((g) => g.toFixed(2)).join("/")}`);

  expect(Math.abs(after.a.left - before.a.left)).toBeLessThanOrEqual(1.5);
  expect(Math.abs(after.c.left - before.c.left)).toBeLessThanOrEqual(1.5);
  expect(Math.abs(after.b.left - before.b.left)).toBeGreaterThan(3);
  expect(Math.abs(gaps[0]! - gaps[1]!)).toBeLessThanOrEqual(1.5);

  await page.keyboard.press("Control+z");
  expect(Math.abs((await screenRect(page.locator(hit("b")))).left - before.b.left)).toBeLessThanOrEqual(1.5);
});

test("五元素且首尾都锁：b、c、d 同时挪到等间隙，a、e 不动，一次 undo 全回", async ({ page }) => {
  const ids = ["a", "b", "c", "d", "e"] as const;
  await selectAll(page, RAW_FIVE, ids);
  const before = {
    a: await screenRect(page.locator(hit("a"))),
    b: await screenRect(page.locator(hit("b"))),
    c: await screenRect(page.locator(hit("c"))),
    d: await screenRect(page.locator(hit("d"))),
    e: await screenRect(page.locator(hit("e"))),
  };

  await page.locator(role("distribute-x")).click();
  await expect(page.locator('[data-role="ui-multi-outline"]')).toHaveCount(4);

  const after = {
    a: await screenRect(page.locator(hit("a"))),
    b: await screenRect(page.locator(hit("b"))),
    c: await screenRect(page.locator(hit("c"))),
    d: await screenRect(page.locator(hit("d"))),
    e: await screenRect(page.locator(hit("e"))),
  };
  const gaps = gapsOf([after.a, after.b, after.c, after.d, after.e]);
  console.log(`[T16c8] five: b ${before.b.left.toFixed(2)}->${after.b.left.toFixed(2)} c ${before.c.left.toFixed(2)}->${after.c.left.toFixed(2)} d ${before.d.left.toFixed(2)}->${after.d.left.toFixed(2)} gaps=${gaps.map((g) => g.toFixed(2)).join("/")}`);

  expect(Math.abs(after.a.left - before.a.left)).toBeLessThanOrEqual(1.5);
  expect(Math.abs(after.e.left - before.e.left)).toBeLessThanOrEqual(1.5);
  for (const [key, rect] of [["b", after.b], ["c", after.c], ["d", after.d]] as const) {
    expect(Math.abs(rect.left - before[key].left)).toBeGreaterThan(3);
  }
  const spread = Math.max(...gaps) - Math.min(...gaps);
  expect(spread).toBeLessThanOrEqual(1.5);

  await page.keyboard.press("Control+z");
  const undo = {
    b: await screenRect(page.locator(hit("b"))),
    c: await screenRect(page.locator(hit("c"))),
    d: await screenRect(page.locator(hit("d"))),
  };
  console.log(`[T16c8] undo: b ${undo.b.left.toFixed(2)} c ${undo.c.left.toFixed(2)} d ${undo.d.left.toFixed(2)}`);
  expect(Math.abs(undo.b.left - before.b.left)).toBeLessThanOrEqual(1.5);
  expect(Math.abs(undo.c.left - before.c.left)).toBeLessThanOrEqual(1.5);
  expect(Math.abs(undo.d.left - before.d.left)).toBeLessThanOrEqual(1.5);
});
