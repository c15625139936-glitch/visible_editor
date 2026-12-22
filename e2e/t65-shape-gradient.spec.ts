/**
 * `E-06` 基础形状（矩形 / 椭圆 / 直线 + 渐变填充）的 e2e。
 *
 * 单测已经覆盖了 schema 的解析、渲染器的 CSS 输出与"新建形状"的判断层，
 * 这里要证的是只有真浏览器 + 整条链路才成立的三件事：
 *   ① 面板点「矩形」→ 画布上真的多出一块元素，且是纯色填充；
 *   ② 把「填充方式」改成渐变 → 同一块元素的 CSS 变成 linear-gradient；
 *   ③ 改渐变终点色 → linear-gradient 的第二个颜色跟着变（说明面板回写真的走到了文档）。
 *
 * 断言用浏览器**归一化之后**的样式（`rgb(59, 130, 246)`），不是面板里的 hex 原文：
 * 归一化是浏览器做的，这里要验的是"浏览器最终拿到的是什么"。
 */
import { expect, test } from "@playwright/test";

import { EDITOR_URL } from "./env.ts";

const RECT = '[data-role="element-shape-rect"]';

test.describe("E-06 基础形状与渐变", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(EDITOR_URL);
    await expect(page.locator('[data-role="editor-topbar-title"]')).toBeVisible({ timeout: 20_000 });
    // 未选中元素时右栏才是"新建"入口
    await expect(page.locator('[data-role="element-add-shape-rect"]')).toBeVisible();
  });

  test("① 点「矩形」：画布多一块纯色矩形，且立刻被选中", async ({ page }) => {
    // fixture 文档里本来就有一块矩形，所以断言"多了一块"而不是"只有一块"
    const before = await page.locator(RECT).count();
    await page.locator('[data-role="element-add-shape-rect"]').click();

    const rect = page.locator(RECT).last();
    await expect(page.locator(RECT)).toHaveCount(before + 1);
    const style = await rect.evaluate((node) => {
      const el = node as HTMLElement;
      return { background: el.style.backgroundColor, image: el.style.backgroundImage };
    });
    expect(style.background).toBe("rgb(59, 130, 246)");
    expect(style.image).toBe("");

    // 新建即选中：右栏出现「填充方式」，说明面板已经切到这个元素
    await expect(page.getByLabel("填充方式")).toHaveValue("solid");
  });

  test("② 填充方式改渐变：同一块元素的样式变成 linear-gradient", async ({ page }) => {
    await page.locator('[data-role="element-add-shape-rect"]').click();
    await page.getByLabel("填充方式").selectOption("gradient");

    const rect = page.locator(RECT).last();
    await expect
      .poll(async () => rect.evaluate((node) => (node as HTMLElement).style.backgroundImage))
      .toContain("linear-gradient");

    const image = await rect.evaluate((node) => (node as HTMLElement).style.backgroundImage);
    // 默认两端同色：0° 语义 → 90deg，两个停靠点都是刚新建的蓝
    expect(image).toContain("90deg");
    expect(image).toContain("rgb(59, 130, 246)");
    // 换成渐变后不再有背景纯色（两套填充不会同时生效）
    expect(await rect.evaluate((node) => (node as HTMLElement).style.backgroundColor)).toBe("");
  });

  test("③ 改渐变终点色：linear-gradient 的第二个颜色跟着变", async ({ page }) => {
    await page.locator('[data-role="element-add-shape-rect"]').click();
    await page.getByLabel("填充方式").selectOption("gradient");
    // 色板是 `input[type=color]`、自带 aria-label「选择颜色」，所以不能按 label 文本取控件；
    // 直接定位「渐变终点色」那一行里的 hex 文本框
    await page
      .locator('[data-role="ui-inspector-field"]')
      .filter({ hasText: "渐变终点色" })
      .locator('input[type="text"]')
      .fill("#9333EA");

    const rect = page.locator(RECT).last();
    await expect
      .poll(async () => rect.evaluate((node) => (node as HTMLElement).style.backgroundImage))
      .toContain("rgb(147, 51, 234)");

    const image = await rect.evaluate((node) => (node as HTMLElement).style.backgroundImage);
    expect(image).toContain("rgb(59, 130, 246)");
    expect(image).toContain("rgb(147, 51, 234)");
  });

  test("④ 直线：新建出来是一条 1px 的横线（纯色用 border-top 画）", async ({ page }) => {
    const before = await page.locator('[data-role="element-shape-line"]').count();
    await page.locator('[data-role="element-add-shape-line"]').click();
    const line = page.locator('[data-role="element-shape-line"]').last();
    await expect(page.locator('[data-role="element-shape-line"]')).toHaveCount(before + 1);
    const border = await line.evaluate((node) => (node as HTMLElement).style.borderTop);
    expect(border).toContain("1px");
    expect(border).toContain("rgb(59, 130, 246)");
  });
});
