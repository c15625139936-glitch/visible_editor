/**
 * `T-09` 时间轴条块多选的 e2e。
 *
 * 要证的只有真浏览器能给的东西：框选（指针拖出橡皮筋）→ 选中集合 → 工具条批量命令
 * 真的改了文档。纯函数（`batch.ts`）的命令序列已在单测里逐条断言，这里只看结果。
 *
 * 框选的起点刻意落在条块**右侧的空白处**再往左拖：条块自身有拖拽/裁剪语义，
 * 从块上起手会被块接走。往左拖还顺带验了反向框（右下往左上）。
 */
import { expect, test } from "@playwright/test";

import { EDITOR_URL } from "./env.ts";

const ELEMENT_BLOCK = '[data-role="timeline-block"][data-kind="element"]';

test.describe("T-09 时间轴条块多选", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(EDITOR_URL);
    await expect(page.locator('[data-role="editor-topbar-title"]')).toBeVisible({ timeout: 20_000 });
    await expect(page.locator(ELEMENT_BLOCK).first()).toBeVisible();
  });

  test("① 框选两段条块 → 选中 2 段，且两段都带选中描边", async ({ page }) => {
    const blocks = page.locator(ELEMENT_BLOCK);
    expect(await blocks.count()).toBeGreaterThanOrEqual(2);
    const first = await blocks.nth(0).boundingBox();
    const second = await blocks.nth(1).boundingBox();
    expect(first).not.toBeNull();
    expect(second).not.toBeNull();
    if (first === null || second === null) return;

    // 从第一段右侧的空白处起手，往左下方拖，覆盖两行
    const startX = first.x + first.width + 40;
    const startY = first.y + first.height / 2;
    const endX = first.x + 2;
    const endY = second.y + second.height / 2;

    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move((startX + endX) / 2, (startY + endY) / 2, { steps: 6 });
    await expect(page.locator('[data-role="timeline-marquee"]')).toHaveCount(1);
    await page.mouse.move(endX, endY, { steps: 6 });
    await page.mouse.up();

    await expect(page.locator('[data-role="timeline-marquee"]')).toHaveCount(0);
    await expect(page.locator('[data-role="timeline-selection-bar"]')).toBeVisible();
    await expect(page.locator('[data-role="timeline-selection-bar"]')).toContainText("选中 2 段");
    await expect(page.locator(`${ELEMENT_BLOCK}[data-selected="true"]`)).toHaveCount(2);
  });

  test("② 后移 100ms：两段一起右移 8px（100ms × 0.08），撤销一次就回位", async ({ page }) => {
    const blocks = page.locator(ELEMENT_BLOCK);

    /**
     * 先各自把右缘往里拖一段。fixture 里两段元素都铺满整幕，起点已经在
     * "场景尾 - 自身时长" 的边界上，直接后移是**合法的空操作**（一条命令都不该发）。
     * 所以先用真裁剪腾出空间——这也顺带验了裁剪与批量平移能接着用。
     */
    for (const index of [0, 1]) {
      const box = await blocks.nth(index).boundingBox();
      if (box === null) return;
      const handle = blocks.nth(index).locator('[data-role="timeline-trim"][data-edge="end"]');
      const handleBox = await handle.boundingBox();
      if (handleBox === null) return;
      await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
      await page.mouse.down();
      await page.mouse.move(handleBox.x - 120, handleBox.y + handleBox.height / 2, { steps: 8 });
      await page.mouse.up();
    }

    const first = await blocks.nth(0).boundingBox();
    const second = await blocks.nth(1).boundingBox();
    if (first === null || second === null) return;
    expect(first.width).toBeLessThan(400);

    await page.mouse.move(first.x + first.width + 40, first.y + first.height / 2);
    await page.mouse.down();
    await page.mouse.move(first.x + 2, second.y + second.height / 2, { steps: 8 });
    await page.mouse.up();
    await expect(page.locator('[data-role="timeline-selection-bar"]')).toContainText("选中 2 段");

    const beforeFirst = (await blocks.nth(0).boundingBox())?.x ?? 0;
    const beforeSecond = (await blocks.nth(1).boundingBox())?.x ?? 0;

    await page.locator('[data-role="timeline-shift-forward"]').click();
    const afterFirst = (await blocks.nth(0).boundingBox())?.x ?? 0;
    const afterSecond = (await blocks.nth(1).boundingBox())?.x ?? 0;

    // 默认 0.08 px/ms → 100ms = 8px
    expect(Math.round(afterFirst - beforeFirst)).toBe(8);
    expect(Math.round(afterSecond - beforeSecond)).toBe(8);

    // 批量平移是**一步**历史：一次撤销两段一起回位
    await page.keyboard.press("ControlOrMeta+z");
    const undoneFirst = (await blocks.nth(0).boundingBox())?.x ?? 0;
    const undoneSecond = (await blocks.nth(1).boundingBox())?.x ?? 0;
    expect(Math.round(undoneFirst)).toBe(Math.round(beforeFirst));
    expect(Math.round(undoneSecond)).toBe(Math.round(beforeSecond));
  });

  test("③ 删除选中：两段条块一起消失", async ({ page }) => {
    const blocks = page.locator(ELEMENT_BLOCK);
    const total = await blocks.count();
    const first = await blocks.nth(0).boundingBox();
    const second = await blocks.nth(1).boundingBox();
    if (first === null || second === null) return;

    await page.mouse.move(first.x + first.width + 40, first.y + first.height / 2);
    await page.mouse.down();
    await page.mouse.move(first.x + 2, second.y + second.height / 2, { steps: 8 });
    await page.mouse.up();
    await expect(page.locator('[data-role="timeline-selection-bar"]')).toContainText("选中 2 段");

    await page.locator('[data-role="timeline-delete-selected"]').click();
    await expect(blocks).toHaveCount(total - 2);
    // 删完清空选中：工具条回到提示语，删除按钮不再挂着已删的 id
    await expect(page.locator('[data-role="timeline-selection-hint"]')).toBeVisible();
  });
  test("④ 拖选中集合里的一段：整组按同一 delta 一起右移（M6）", async ({ page }) => {
    const blocks = page.locator(ELEMENT_BLOCK);

    // 腾出空间：两段都铺满整幕，起点顶着右边界，直接右拖是空操作
    for (const index of [0, 1]) {
      const handle = blocks.nth(index).locator('[data-role="timeline-trim"][data-edge="end"]');
      const handleBox = await handle.boundingBox();
      if (handleBox === null) return;
      await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
      await page.mouse.down();
      await page.mouse.move(handleBox.x - 160, handleBox.y + handleBox.height / 2, { steps: 8 });
      await page.mouse.up();
    }

    // 框选两段
    const firstBox = await blocks.nth(0).boundingBox();
    const secondBox = await blocks.nth(1).boundingBox();
    if (firstBox === null || secondBox === null) return;
    await page.mouse.move(firstBox.x + firstBox.width + 40, firstBox.y + firstBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(firstBox.x + 2, secondBox.y + secondBox.height / 2, { steps: 8 });
    await page.mouse.up();
    await expect(page.locator('[data-role="timeline-selection-bar"]')).toContainText("选中 2 段");

    const beforeFirst = (await blocks.nth(0).boundingBox())?.x ?? 0;
    const beforeSecond = (await blocks.nth(1).boundingBox())?.x ?? 0;

    // 只拖第一段，右移 16px（16 ÷ 0.08 = 200ms）
    const dragBox = await blocks.nth(0).boundingBox();
    if (dragBox === null) return;
    const grabX = dragBox.x + dragBox.width / 2;
    const grabY = dragBox.y + dragBox.height / 2;
    await page.mouse.move(grabX, grabY);
    await page.mouse.down();
    await page.mouse.move(grabX + 8, grabY, { steps: 4 });
    await page.mouse.move(grabX + 16, grabY, { steps: 4 });
    await page.mouse.up();

    const afterFirst = (await blocks.nth(0).boundingBox())?.x ?? 0;
    const afterSecond = (await blocks.nth(1).boundingBox())?.x ?? 0;

    // 两段都跟着走，且走的距离相同——间距不变才是"整组"
    expect(Math.round(afterFirst - beforeFirst)).toBe(16);
    expect(Math.round(afterSecond - beforeSecond)).toBe(16);

    // 整组是一次历史：一次撤销两段一起回位
    await page.keyboard.press("ControlOrMeta+z");
    const undoneFirst = (await blocks.nth(0).boundingBox())?.x ?? 0;
    const undoneSecond = (await blocks.nth(1).boundingBox())?.x ?? 0;
    expect(Math.round(undoneFirst)).toBe(Math.round(beforeFirst));
    expect(Math.round(undoneSecond)).toBe(Math.round(beforeSecond));
  });
});
