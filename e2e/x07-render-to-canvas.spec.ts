/**
 * X07 离屏导出 harness 的 e2e 骨架。**整条 skip，由 T39 启用**
 * （05 第 151 行把 X07 列为 T39 的软依赖，反向就是这条用例）。
 *
 * 依赖与配置不在本轮落地：
 * - `@playwright/test` 尚未进 catalog / 任何 package.json；
 * - `e2e/playwright.config.ts`（含 webServer 与 fixtures 目录的静态服务）属 T17。
 * 所以本文件目前不参与任何 typecheck / test 任务，只是把断言口径写清楚。
 *
 * 只断言结构与流程：帧数、位图尺寸、离屏容器与 ObjectURL 的清理、中断后不再回调。
 * **不写像素断言**——像素基线要等渲染层稳定后由 T39 拍摄（见 40 号规则）。
 */
import { expect, test } from "@playwright/test";

const HARNESS_URL = "/e2e/fixtures/frame-harness.html";

interface HarnessResult {
  frameCount: number;
  marks: string[];
  errors: string[];
}

test.describe("X07 renderToCanvas 离屏导出（由 T39 启用）", () => {
  test.skip(true, "待 T39：需要 Playwright 配置（T17）与 harness 打包入口");

  test("harness 就绪，导出帧数等于 planFrames 的规划", async ({ page }) => {
    await page.goto(HARNESS_URL);
    await page.waitForFunction(() => window.__frameHarness?.status === "ready");

    const result: HarnessResult = await page.evaluate(() =>
      window.__frameHarness.run({ width: 640, height: 360, dpr: 1, fps: 25 }),
    );

    // 用例文档总长 100ms @25fps → 3 帧
    expect(result.errors).toEqual([]);
    expect(result.frameCount).toBe(3);
    expect(result.marks).toEqual(["640x360", "640x360", "640x360"]);
  });

  test("dpr=2 时位图尺寸翻倍，逻辑坐标不变", async ({ page }) => {
    await page.goto(HARNESS_URL);
    await page.waitForFunction(() => window.__frameHarness?.status === "ready");

    const result: HarnessResult = await page.evaluate(() =>
      window.__frameHarness.run({ width: 640, height: 360, dpr: 2, fps: 25 }),
    );

    expect(result.marks).toEqual(["1280x720", "1280x720", "1280x720"]);
  });

  test("导出结束后不留离屏容器，ObjectURL 全部释放", async ({ page }) => {
    await page.goto(HARNESS_URL);
    await page.waitForFunction(() => window.__frameHarness?.status === "ready");

    await page.evaluate(() => window.__frameHarness.run({ width: 320, height: 180, dpr: 1, fps: 25 }));

    const leftovers = await page.evaluate(() => ({
      frames: document.querySelectorAll('[data-role="export-frame"]').length,
      urls: window.__frameHarness.liveObjectUrls,
    }));
    expect(leftovers.frames).toBe(0);
    expect(leftovers.urls).toBe(0);
  });

  test("中断后回调不再增加", async ({ page }) => {
    await page.goto(HARNESS_URL);
    await page.waitForFunction(() => window.__frameHarness?.status === "ready");

    const result: HarnessResult = await page.evaluate(async () => {
      const controller = new AbortController();
      const seen: number[] = [];
      await window.__frameHarness.run({
        width: 640,
        height: 360,
        dpr: 1,
        fps: 25,
        signal: controller.signal,
        onEachFrame: () => {
          seen.push(1);
          if (seen.length === 1) controller.abort();
        },
      });
      return { frameCount: seen.length, marks: [], errors: [] };
    });

    expect(result.frameCount).toBe(1);
  });
});
