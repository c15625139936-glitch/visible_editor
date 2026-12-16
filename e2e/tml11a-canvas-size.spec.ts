/**
 * TML-11a：画布尺寸只读展示（真浏览器）。
 *
 * jsdom 里能验的只有"文案来自 doc、理由点得开"；本 spec 补两件只有布局存在时才成立的事：
 *
 * 1. 尺寸/画幅比在真编辑器里读得出（`画布 640 × 360 · 16:9 · 锁定`）；
 * 2. 展开的理由气泡**没有盖住画布中心** —— 用一个浮层来解释"为什么不能改"，
 *    结果把正在看的画面糊住，那是把一个体验洞换成另一个。
 */
import { expect, test } from "@playwright/test";

const DOC = {
  version: 1,
  id: "tml11a",
  title: "TML-11a 画布尺寸",
  canvas: { width: 1280, height: 720, background: "#FFFFFF", fps: 30 },
  scenes: [
    {
      id: "s0",
      name: "S1",
      duration: 3000,
      background: "#FFFFFF",
      elements: [],
      audio: [],
      animations: [],
    },
  ],
};

const URL = `/?doc=${Buffer.from(JSON.stringify(DOC), "utf8").toString("base64url")}`;

test("TML-11a 顶栏读出 doc 里的真尺寸与画幅比，理由可展开可收起", async ({ page }) => {
  await page.goto(URL);
  const chip = page.locator('[data-role="canvas-size"]');
  await expect(chip).toBeVisible({ timeout: 20_000 });
  await expect(chip).toHaveText(/画布 1280 × 720 · 16:9 · 锁定/u);

  const note = page.locator('[data-role="canvas-lock-note"]');
  await expect(note).toHaveCount(0);

  await chip.click();
  await expect(note).toBeVisible();
  await expect(note).toContainText("canvas.set");
  await expect(chip).toHaveAttribute("aria-expanded", "true");

  // 画布中心不该被这层说明压住：取中心点的命中元素，必须落在画布区内
  const canvasArea = await page.locator('[data-role="editor-canvasarea"]').boundingBox();
  if (canvasArea === null) throw new Error("没有画布区");
  const hit = await page.evaluate(
    ([x, y]: [number, number]) => {
      const el = document.elementFromPoint(x, y);
      const area = el?.closest('[data-role="editor-canvasarea"]');
      return area !== null && area !== undefined;
    },
    [canvasArea.x + canvasArea.width / 2, canvasArea.y + canvasArea.height / 2] as [number, number],
  );
  expect(hit).toBe(true);

  await chip.click();
  await expect(note).toHaveCount(0);
});
