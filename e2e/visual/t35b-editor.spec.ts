/**
 * T35-b 视觉基线：三张图钉住编辑器的三种稳定形态（首页 / 选中元素 / 模板面板）。
 *
 * **为什么用 `?doc=` 而不是 `goto("/")`**：本机存在 `apps/editor/.env.local`，默认路径会
 * 先尝试 `getDoc`（最长 2 秒）再降级 fixture，右下角徽标的 `reason` 取决于 supabase 栈
 * 是否在跑——截图会因此不稳定。`?doc=` 是纯同步路径（`source=url` / `reason=none`），
 * 与任何外部服务无关。文档里也刻意**不放音频**（fixture 的音频是 HTTP 流，加载时序会抖）。
 *
 * **基线绑定本机**：字体与 Chromium 渲染跨机不同，换机需 `--update-snapshots` 重录。
 * 仓库没有 `.github/workflows`，所以这是**本地护栏**，不是 CI 卡口（docs 90 会写明）。
 */
import { expect, test } from "@playwright/test";

function encodeDoc(doc: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(doc));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/u, "");
}

const RAW = {
  version: 1,
  id: "doc-t35b",
  title: "视觉基线",
  canvas: { width: 1280, height: 720, background: "#0F172A", fps: 30 },
  scenes: [
    {
      id: "scene-1",
      name: "封面",
      duration: 5000,
      background: "#0F172A",
      elements: [
        {
          id: "t1",
          type: "text",
          text: "第一幕：标题",
          transform: { x: 0.1, y: 0.18, width: 0.6, height: 0.16 },
          timing: { start: 0, duration: 5000 },
          style: { fontSize: 48, color: "#F8FAFC" },
        },
        {
          id: "s1",
          type: "shape",
          shape: "rect",
          fill: "#3B82F6",
          transform: { x: 0.28, y: 0.46, width: 0.44, height: 0.32 },
          timing: { start: 0, duration: 5000 },
        },
      ],
      audio: [],
      animations: [],
    },
    {
      id: "scene-2",
      name: "内容",
      duration: 4000,
      background: "#0F172A",
      elements: [
        {
          id: "t2",
          type: "text",
          text: "第二幕：正文",
          transform: { x: 0.1, y: 0.2, width: 0.6, height: 0.16 },
          timing: { start: 0, duration: 4000 },
          style: { fontSize: 40, color: "#F8FAFC" },
        },
      ],
      audio: [],
      animations: [],
    },
  ],
};

const hit = (id: string): string => '[data-role="ui-element-hit"][data-element-id="' + id + '"]';

test("视觉基线：首页 / 选中元素 / 模板面板", async ({ page }) => {
  await page.goto(`/?doc=${encodeDoc(RAW)}`);
  await expect(page.locator('[data-role="editor-scene-item"]')).toHaveCount(2);
  // 鼠标移出画面，避免 hover 态被拍进去
  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot("editor-home.png", { animations: "disabled" });

  await page.locator(hit("t1")).click();
  await expect(page.locator('[data-role="ui-element-hit"]').first()).toBeVisible();
  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot("editor-selected.png", { animations: "disabled" });

  await page.locator('[data-role="new-doc"]').click();
  await expect(page.locator('[data-role="template-card"]')).toHaveCount(6);
  await expect(page).toHaveScreenshot("editor-templates.png", { animations: "disabled" });
});
