/**
 * `P-07` 导出 / 导入工程文件的 e2e（真浏览器，本地 fixture 文档，不需要 Supabase）。
 *
 * 单测已经覆盖了格式与解析的每一条失败分支，这里要证的是三件只有真浏览器才成立的事：
 *   ① 点「导出工程」真的落了一个文件，内容能被 `JSON.parse` 且 `kind` 是对的；
 *   ② 选一个文件真的把编辑器的文档换掉了（标题变了），**并且 Cmd+Z 能退回去**；
 *   ③ 拒绝时文档一动不动（用标题当锚点）。
 */
import { readFile, writeFile } from "node:fs/promises";

import { expect, test } from "@playwright/test";

import { EDITOR_URL } from "./env.ts";

/** 一份最小但合法的工程文件；标题故意与 fixture 不同，好确认"真的换掉了" */
function projectText(title: string, schemaVersion = 1): string {
  const doc = {
    version: 1,
    id: "p07-imported",
    title,
    canvas: { width: 640, height: 360, background: "#FFFFFF", fps: 30 },
    scenes: [
      {
        id: "s1",
        name: "S1",
        duration: 1000,
        background: "#FFFFFF",
        audio: [],
        animations: [],
        elements: [
          {
            id: "t1",
            type: "text",
            name: "标题",
            text: "导入",
            transform: { x: 0.1, y: 0.35, width: 0.6, height: 0.3, rotation: 0 },
            opacity: 1,
            zIndex: 1,
            locked: false,
            timing: { start: 0, duration: 1000 },
            style: {
              fontSize: 48,
              fontFamily: "system-ui",
              fontWeight: 700,
              color: "#111111",
              align: "left",
              lineHeight: 1.4,
              letterSpacing: 0,
            },
          },
        ],
      },
    ],
  };
  return JSON.stringify({ kind: "ve.project", schemaVersion, exportedAt: "", doc }, null, 2);
}

test.describe("P-07 工程文件导出 / 导入", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(EDITOR_URL);
    await expect(page.locator('[data-role="editor-topbar-title"]')).toBeVisible({ timeout: 20_000 });
  });

  test("① 导出工程：落一个 JSON，kind 正确、doc 是当前文档", async ({ page }) => {
    const downloaded = page.waitForEvent("download", { timeout: 30_000 });
    // M1 起导出四项收进「导出 ▾」：入口换了位置，动作没变
    await page.locator('[data-role="editor-export-more"]').click();
    await page.locator('[data-role="editor-export-project"]').click();
    const download = await downloaded;

    expect(download.suggestedFilename()).toMatch(/^project-.+-\d{8}-\d{4}\.json$/);
    const path = await download.path();
    expect(path, "下载没有落到临时文件").not.toBeNull();
    const parsed = JSON.parse(await readFile(path as string, "utf8")) as {
      kind: string;
      schemaVersion: number;
      doc: { title: string; scenes: unknown[] };
    };
    expect(parsed.kind).toBe("ve.project");
    expect(parsed.schemaVersion).toBe(1);
    expect(parsed.doc.title).toBe(await page.locator('[data-role="editor-topbar-title"]').innerText());
    expect(parsed.doc.scenes.length).toBeGreaterThan(0);

    // 界面上要留一句人话，不能"点了没反应"
    await expect(page.locator('[data-role="project-note"]')).toContainText("已导出");
  });

  test("② 导入工程：文档真的换了，且 Cmd+Z 能退回导入前", async ({ page }, testInfo) => {
    const before = await page.locator('[data-role="editor-topbar-title"]').innerText();
    const file = testInfo.outputPath("project-import.json");
    await writeFile(file, projectText("导入进来的作品"), "utf8");

    await page.locator('[data-role="import-project-input"]').setInputFiles(file);
    await expect(page.locator('[data-role="editor-topbar-title"]')).toHaveText("导入进来的作品");
    await expect(page.locator('[data-role="project-note"]')).toContainText("可撤销");

    await page.keyboard.press("ControlOrMeta+z");
    await expect(page.locator('[data-role="editor-topbar-title"]')).toHaveText(before);
  });

  test("④ 导出工程包：落一个真 zip，包里有 project.json 清单", async ({ page }) => {
    test.setTimeout(60_000);
    const downloaded = page.waitForEvent("download", { timeout: 45_000 });
    // 工程包收在「导出工程 ▾」里：先开菜单再点选项（顶栏不再并排两个按钮）
    await page.locator('[data-role="editor-export-more"]').click();
    await page.locator('[data-role="editor-export-bundle"]').click();
    const download = await downloaded;

    expect(download.suggestedFilename()).toMatch(/^project-.+-\d{8}-\d{4}\.zip$/);
    const path = await download.path();
    expect(path, "下载没有落到临时文件").not.toBeNull();
    const bytes = await readFile(path as string);

    // 真 zip：本地头 PK\x03\x04
    expect([...bytes.subarray(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04]);
    // 清单文件名以明文存在于包里（store 不压缩，可直接在字节里找到）
    expect(bytes.includes(Buffer.from("project.json", "utf8"))).toBe(true);
    // 素材名也进包（fixture 的音频）或在提示里如实说明取不到
    const note = page.locator('[data-role="project-note"]');
    await expect(note).toContainText("已导出");
    await expect(note).toContainText(".zip");
  });

  test("③ 拒绝：v2 的工程文件不导入，文档一个字都不动", async ({ page }, testInfo) => {
    const before = await page.locator('[data-role="editor-topbar-title"]').innerText();
    const file = testInfo.outputPath("project-v2.json");
    await writeFile(file, projectText("未来的作品", 2), "utf8");

    await page.locator('[data-role="import-project-input"]').setInputFiles(file);
    await expect(page.locator('[data-role="project-note"]')).toContainText("v2");
    await expect(page.locator('[data-role="editor-topbar-title"]')).toHaveText(before);
  });
});
