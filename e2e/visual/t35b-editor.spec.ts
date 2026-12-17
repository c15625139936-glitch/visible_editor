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

  /**
   * 多选态（`VIS-02`）：第四十八刀给右栏加了「删除 N 个 / 复制 N 个」的批量行，
   * 但它是 `selectedElementIds.length > 1` 的条件分支——三张既有基线分别是
   * 无选中 / 单选 / 模板模态，**一张都进不去那条分支**，于是批量行此前没有任何视觉守卫。
   * 这里补第四张，钉住"两个元素选中时右栏长什么样"。
   *
   * Shift + 点第二个元素：与 `t15b-marquee` 同一条路径（加选），不用新造手势。
   */
  await page.keyboard.down("Shift");
  await page.locator(hit("s1")).click();
  await page.keyboard.up("Shift");
  await expect(page.locator('[data-role="element-actions-many"]')).toBeVisible();
  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot("editor-multi-select.png", { animations: "disabled" });

  /**
   * 拍完多选必须把选中**还原成 `{t1}`**，再进模板面板。
   *
   * 第一次录这条时我没做这一步，`editor-templates` 当场 +176 字节——模板模态的半透明
   * 遮罩后面，右栏正显示着多选批量行，画布上也多了一个 s1 的选中框。
   * 这是第四十六刀那条教训的另一面：**遮罩后面的像素照样会变**。
   * 抹平状态比接受一张"顺手变了"的基线更值：旧基线继续只对「单选 t1」负责，
   * 任何一次 ` M` 都还能归因到唯一的改动。
   */
  await page.locator(hit("t1")).click();
  await expect(page.locator('[data-role="element-actions-many"]')).toHaveCount(0);
  await page.mouse.move(0, 0);

  await page.locator('[data-role="new-doc"]').click();
  await expect(page.locator('[data-role="template-card"]')).toHaveCount(6);
  await expect(page).toHaveScreenshot("editor-templates.png", { animations: "disabled" });
});
