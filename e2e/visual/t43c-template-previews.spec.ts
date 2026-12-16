/**
 * T43-c：生成 6 张模板静态预览图（`apps/editor/public/templates/<id>.png`）。
 *
 * 这是一条**生成器**，不是断言器：它把当前模板的活渲染截成 png，供后续把卡片切成 `<img>`。
 * 截图目标固定在 `[data-role="template-preview"]`，所以将来卡片换成 `<img>` 之后，
 * 这条 spec 仍然能跑（那时它截到的就是 img 本身，等于自检"图与卡片一致"）。
 *
 * 跑法（r2 副本，端口 5273 需先起）：
 *   (pnpm --filter @repo/editor exec vite --port 5273 > /tmp/c-dev.log 2>&1 &)
 *   E2E_EDITOR_URL=http://localhost:5273 E2E_EXTERNAL=1 CI=1 pnpm --filter @repo/e2e e2e t43c
 */
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";

// 2x 出图：卡片按 208 CSS px 显示，1x 图在 Retina 上会糊
test.use({ deviceScaleFactor: 2 });

const OUT_DIR = resolve(process.cwd(), "../apps/editor/public/templates");

test("生成 6 张模板静态预览图", async ({ page }) => {
  await page.goto("/?preview=live");
  await page.locator('[data-role="new-doc"]').click();
  await expect(page.locator('[data-role="template-card"]')).toHaveCount(6);

  mkdirSync(OUT_DIR, { recursive: true });
  const previews = page.locator('[data-role="template-preview"]');
  await expect(previews).toHaveCount(6);

  for (let index = 0; index < 6; index += 1) {
    const node = previews.nth(index);
    const id = await node.getAttribute("data-template-preview-id");
    if (id === null) throw new Error(`第 ${index} 张预览缺少 data-template-preview-id`);
    await node.screenshot({ path: resolve(OUT_DIR, `${id}.png`) });
  }
});
