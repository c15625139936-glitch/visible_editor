/**
 * T15-a：层级命令（置顶 / 上移 / 下移 / 置底）的 e2e。
 *
 * 断开点选（`planLayer`）与单测（`layerCommands`）之后，这里只验两件在浏览器里才成立的事：
 * ① **顺序真的变了**——判据是 `ui-element-hit` 的 DOM 顺序，而 `ElementLayer` 按 settle 后的
 *    snapshot（zIndex 升序）渲染，所以 DOM 顺序就是视觉堆叠顺序，不用像素探针；
 * ② **一次点击 = 一条历史**——多选置底后按一次 Ctrl+z，整组回位。
 *
 * 三元素刻意**不重叠**：重叠时点击命中的永远是最上面那个，选不出中间元素，
 * 这条 spec 要验的是顺序而不是命中优先级。
 */
import { expect, test, type Page } from "@playwright/test";

const RAW = {
  version: 1,
  id: "doc-t15a-layer",
  title: "层级 e2e",
  canvas: { width: 1280, height: 720 },
  scenes: [
    {
      id: "scene-1",
      name: "层级",
      duration: 5000,
      elements: [
        { id: "a", type: "shape", shape: "rect", timing: { start: 0, duration: 5000 }, transform: { x: 0.1, y: 0.2, width: 0.2, height: 0.1 } },
        { id: "b", type: "shape", shape: "rect", timing: { start: 0, duration: 5000 }, transform: { x: 0.45, y: 0.45, width: 0.2, height: 0.1 } },
        { id: "c", type: "shape", shape: "rect", timing: { start: 0, duration: 5000 }, transform: { x: 0.8, y: 0.7, width: 0.2, height: 0.1 } },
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

/** DOM 顺序 = zIndex 升序 = 视觉堆叠（从底到顶） */
async function layerOrder(page: Page): Promise<string[]> {
  return await page
    .locator('[data-role="ui-element-hit"]')
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-element-id") ?? ""));
}

async function open(page: Page): Promise<void> {
  await page.goto(URL);
  await expect(page.locator(hit("a")).first()).toBeVisible();
  expect(await layerOrder(page)).toEqual(["a", "b", "c"]);
}

async function pick(page: Page, ids: readonly string[]): Promise<void> {
  await page.locator(hit(ids[0]!)).first().click();
  if (ids.length > 1) {
    await page.keyboard.down("Shift");
    for (const id of ids.slice(1)) await page.locator(hit(id)).first().click();
    await page.keyboard.up("Shift");
  }
  await expect(page.locator('[data-role="ui-multi-outline"]')).toHaveCount(Math.max(ids.length - 1, 0));
}

test("单元素置顶：b 挪到栈顶，一次 undo 回原位", async ({ page }) => {
  await open(page);
  await pick(page, ["b"]);
  await expect(page.locator('[data-role="ui-layer-top"]')).toBeEnabled();

  await page.locator('[data-role="ui-layer-top"]').click();
  console.log(`[T15a] 置顶后顺序 ${(await layerOrder(page)).join(",")}`);
  expect(await layerOrder(page)).toEqual(["a", "c", "b"]);

  await page.keyboard.press("Control+z");
  expect(await layerOrder(page)).toEqual(["a", "b", "c"]);
});

test("上移一格：中间元素与上邻交换，已在底的元素不动", async ({ page }) => {
  await open(page);
  await pick(page, ["b"]);
  await page.locator('[data-role="ui-layer-up"]').click();
  expect(await layerOrder(page)).toEqual(["b", "a", "c"]);

  // b 已在栈底 → 上移按钮置灰（no-op 不发命令）
  await expect(page.locator('[data-role="ui-layer-up"]')).toBeDisabled();
});

test("多选置底：一次点击一条历史，一次 undo 整组回位", async ({ page }) => {
  await open(page);
  await pick(page, ["b", "c"]);
  await expect(page.locator('[data-role="ui-layer-bottom"]')).toBeEnabled();

  await page.locator('[data-role="ui-layer-bottom"]').click();
  console.log(`[T15a] 置底后顺序 ${(await layerOrder(page)).join(",")}`);
  // b 与 c 的相对顺序不变（b 仍压在 c 下面）
  expect(await layerOrder(page)).toEqual(["b", "c", "a"]);

  await page.keyboard.press("Control+z");
  expect(await layerOrder(page)).toEqual(["a", "b", "c"]);
});

test("全选：四个层级按钮全部置灰", async ({ page }) => {
  await open(page);
  await pick(page, ["a", "b", "c"]);
  for (const role of ["top", "up", "down", "bottom"]) {
    await expect(page.locator(`[data-role="ui-layer-${role}"]`)).toBeDisabled();
  }
});
