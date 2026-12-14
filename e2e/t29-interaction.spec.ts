/**
 * T29 条块交互（拖拽 / trim / 吸附 / 分割）。
 *
 * 走 5175 的 interaction harness，不走编辑器页：这里要的是「真指针位移 → 意图」，
 * 不是整条编辑流程。文档在浏览器内造（scene 5000ms、el-a 1000+400、el-b 2000+1000），
 * 默认 0.08 pxPerMs 下 1px = 12.5ms。
 *
 * 判据只看意图、不看 doc —— T29 的边界就是「只出意图、不落库」，
 * 落库归 T14/T26，所以这里断言意图里的绝对毫秒与吸附命中。
 */
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

const INTERACTION_URL = "http://localhost:5175/fixtures/interaction-harness.html";
const PX_PER_MS = 0.08;
const ELEMENT_SELECTOR = '[data-role="timeline-block"][data-kind="element"]';
const SCENE_SELECTOR = '[data-role="timeline-block"][data-kind="scene"]';

interface MoveIntent {
  readonly blockId: string;
  readonly mode: string;
  readonly startMs: number;
  readonly durationMs: number;
  readonly snappedToMs: number | null;
  readonly elementId?: string;
}

interface SplitIntent {
  readonly head: { startMs: number; durationMs: number };
  readonly tail: { startMs: number; durationMs: number };
}

interface Probe {
  readonly moves: MoveIntent[];
  readonly splits: SplitIntent[];
}

const readProbe = (page: Page): Promise<Probe> =>
  page.evaluate(() => (window as unknown as { __t29: Probe }).__t29);

async function boxOf(page: Page, selector: string, index: number) {
  const box = await page.locator(selector).nth(index).boundingBox();
  if (box === null) throw new Error(`没有 boundingBox: ${selector}[${String(index)}]`);
  return box;
}

test.describe("T29 条块交互", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(INTERACTION_URL);
    await expect(page.locator('[data-role="timeline"]')).toBeVisible({ timeout: 20_000 });
  });

  test("拖 200 次位移后仍等于绝对值换算，不累积漂移", async ({ page }) => {
    const box = await boxOf(page, ELEMENT_SELECTOR, 0);
    const originX = box.x + box.width / 2;
    const originY = box.y + box.height / 2;
    await page.mouse.move(originX, originY);
    await page.mouse.down();
    for (let step = 1; step <= 200; step += 1) {
      await page.mouse.move(originX + step, originY);
    }
    await page.mouse.up();
    const probe = await readProbe(page);
    expect(probe.moves).toHaveLength(1);
    const intent = probe.moves[0] as MoveIntent;
    expect(intent.elementId).toBe("el-a");
    expect(intent.mode).toBe("move");
    expect(intent.startMs).toBe(1000 + Math.round(200 / PX_PER_MS));
    expect(intent.durationMs).toBe(400);
    expect(intent.snappedToMs).toBeNull();
  });

  test("松手时吸到相邻块起点", async ({ page }) => {
    const box = await boxOf(page, ELEMENT_SELECTOR, 0);
    const originX = box.x + box.width / 2;
    const originY = box.y + box.height / 2;
    await page.mouse.move(originX, originY);
    await page.mouse.down();
    await page.mouse.move(originX + 76, originY);
    await page.mouse.up();
    const intent = (await readProbe(page)).moves[0] as MoveIntent;
    expect(intent.startMs).toBe(2000);
    expect(intent.snappedToMs).toBe(2000);
  });

  test("trim-end 加长 250ms 且不越过场景末尾", async ({ page }) => {
    const box = await boxOf(page, ELEMENT_SELECTOR, 1);
    const x = box.x + box.width - 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 20, y);
    await page.mouse.up();
    const intent = (await readProbe(page)).moves[0] as MoveIntent;
    expect(intent.mode).toBe("trim-end");
    expect(intent.startMs).toBe(2000);
    expect(intent.durationMs).toBe(1250);
  });

  test("双击块中点分割成等长两段", async ({ page }) => {
    const box = await boxOf(page, ELEMENT_SELECTOR, 0);
    await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
    const probe = await readProbe(page);
    expect(probe.splits).toHaveLength(1);
    const split = probe.splits[0] as SplitIntent;
    expect(split.head).toEqual({ startMs: 1000, durationMs: 200 });
    expect(split.tail).toEqual({ startMs: 1200, durationMs: 200 });
  });

  test("L1 场景块拖动只产出 scene 意图（重排用），不产出元素意图", async ({ page }) => {
    const box = await boxOf(page, SCENE_SELECTOR, 0);
    const originX = box.x + box.width / 2;
    const originY = box.y + box.height / 2;
    await page.mouse.move(originX, originY);
    await page.mouse.down();
    await page.mouse.move(originX + 40, originY);
    await page.mouse.up();
    const moves = (await readProbe(page)).moves;
    expect(moves).toHaveLength(1);
    expect(moves[0]!).toMatchObject({ kind: "scene", mode: "move", blockId: "scene:s0", durationMs: 5000 });
  });
});
