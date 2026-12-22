/**
 * `E-08` 成组的 e2e：只有真浏览器 + 真指针事件才成立的那几件事。
 *
 * 单测（`grouping.test.ts` / `group-ui.test.tsx`）已经证过命令序列与面板接线，
 * 这里只补三件必须过真交互的：
 *   ① 框选两块的入口真实可用 → 点「成组」后右栏变成组窗口；
 *   ② 成组后点其中**一块**（不加 Shift）→ 两块一起选中；
 *   ③ 改组起点 → 面板读回的值跟文档走；解散后组区块消失、回到普通多选。
 */
import { expect, test } from "@playwright/test";

import { EDITOR_URL } from "./env.ts";

const T1 = '[data-role="ui-element-hit"][data-element-id="t1"]';
const S1 = '[data-role="ui-element-hit"][data-element-id="s1"]';

test.describe("E-08 成组", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(EDITOR_URL);
    await expect(page.locator('[data-role="editor-topbar-title"]')).toBeVisible({ timeout: 20_000 });
    await expect(page.locator(T1)).toBeVisible();
    await expect(page.locator(S1)).toBeVisible();
  });

  test("① 选中两块 → 成组 → 右栏换成组窗口", async ({ page }) => {
    await page.locator(T1).click();
    await page.keyboard.down("Shift");
    await page.locator(S1).click();
    await page.keyboard.up("Shift");

    const create = page.locator('[data-role="element-group-create"]');
    await expect(create).toBeEnabled();
    await create.click();

    await expect(page.locator('[data-role="element-group-title"]')).toBeVisible();
    await expect(page.locator('[data-role="element-group-title"]')).toContainText("2 个元素共用进出场");
    await expect(page.locator('[data-role="group-start"]')).toBeVisible();
    await expect(page.locator('[data-role="group-duration"]')).toBeVisible();
    await expect(page.locator('[data-role="element-group-create"]')).toHaveCount(0);
  });

  test("② 成组后单独点一块：两块一起选中", async ({ page }) => {
    await page.locator(T1).click();
    await page.keyboard.down("Shift");
    await page.locator(S1).click();
    await page.keyboard.up("Shift");
    await page.locator('[data-role="element-group-create"]').click();

    // 先清掉选中：点画布空白处
    await page.locator('[data-role="editor-canvasarea"]').click({ position: { x: 4, y: 4 } });
    await expect(page.locator('[data-role="ui-multi-outline"]')).toHaveCount(0);

    await page.locator(T1).click();
    await expect(page.locator('[data-role="ui-multi-outline"]')).toHaveCount(1);
    await expect(page.locator('[data-role="element-group-title"]')).toBeVisible();
  });

  test("③ 改组起点写回文档，解散后回到普通多选", async ({ page }) => {
    await page.locator(T1).click();
    await page.keyboard.down("Shift");
    await page.locator(S1).click();
    await page.keyboard.up("Shift");
    await page.locator('[data-role="element-group-create"]').click();

    const start = page.locator('[data-role="group-start"]');
    const original = await start.inputValue();
    await start.fill("300");
    await start.blur();
    // 面板是 defaultValue + key 重挂：值变了说明文档真的变了并被读回来
    await expect(page.locator('[data-role="group-start"]')).toHaveValue("300");
    expect(original).not.toBe("300");

    await page.locator('[data-role="group-dissolve"]').click();
    await expect(page.locator('[data-role="element-group-title"]')).toHaveCount(0);
    await expect(page.locator('[data-role="element-group-create"]')).toBeEnabled();
    // 解散后仍是两块选中（组员全进全出的另一半：解散不改变选中集合）
    await expect(page.locator('[data-role="ui-multi-outline"]')).toHaveCount(1);
  });
});
