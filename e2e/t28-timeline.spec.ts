/**
 * T28-b：时间轴在 500 场景文档下的虚拟化与滚动帧率。
 *
 * 走 5175 的 timeline harness（`fixtures/timeline-harness.html`），不走编辑器页 `?doc=`：
 * URL 走 HTTP 请求行，Node http 默认 maxHeaderSize 只有 16KB，500 场景的 base64url
 * 约 150KB，请求被直接拒掉、页面白屏（实测过一次，页面快照里连 `editor-shell` 都没有）。
 *
 * 判据两条：
 * 1. 结构：滚 60 帧后 `timeline-block` 节点数仍小于块总数（500+1），证明虚拟化在滚动中成立；
 * 2. 帧率：60 帧平均间隔打印并断言 ≤ 20ms（约 50fps）。不写 60fps 硬阈值是刻意的——
 *    冷启动首帧与机器差异都会抖，硬阈值只会变成假红；实测值记进 docs 再收紧。
 *
 * 1000 条块在本 schema 里造不出来：`scenes` 上限 500，而 L2 只展开选中场景，
 * 所以 500 场景就是能压到的上限，不伪造超限数据凑数。
 */
import { expect, test } from "@playwright/test";

const TIMELINE_URL = "http://localhost:5175/fixtures/timeline-harness.html";
const SCENE_COUNT = 500;
const FRAME_TARGET = 60;
const AVERAGE_INTERVAL_MS = 20;

test.describe("T28 时间轴", () => {
  test("500 场景滚动时只渲染窗口内条块，帧间隔不劣化", async ({ page }) => {
    await page.goto(TIMELINE_URL);
    await expect(page.locator('[data-role="timeline"]')).toBeVisible({ timeout: 20_000 });

    const metrics = await page.evaluate(
      async ({ frameTarget }: { frameTarget: number }) => {
        const scroller = document.querySelector('[data-role="timeline-scroller"]');
        if (!(scroller instanceof HTMLElement)) throw new Error("找不到 timeline-scroller");
        const maxScroll = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
        const span = Math.max(1, maxScroll);
        const intervals: number[] = [];
        let last = 0;
        let frames = 0;
        await new Promise<void>((resolve) => {
          const step = (now: number): void => {
            if (last !== 0) intervals.push(now - last);
            last = now;
            frames += 1;
            scroller.scrollLeft = (scroller.scrollLeft + 600) % span;
            if (frames >= frameTarget) resolve();
            else requestAnimationFrame(step);
          };
          requestAnimationFrame(step);
        });
        const average =
          intervals.reduce((sum, value) => sum + value, 0) / Math.max(1, intervals.length);
        return {
          blocks: document.querySelectorAll('[data-role="timeline-block"]').length,
          average,
          maxScroll,
          frames,
        };
      },
      { frameTarget: FRAME_TARGET },
    );

    console.log(
      `T28-b 实测 blocks=${String(metrics.blocks)} avg=${metrics.average.toFixed(2)}ms maxScroll=${String(metrics.maxScroll)}`,
    );
    expect(metrics.maxScroll).toBeGreaterThan(0);
    expect(metrics.blocks).toBeGreaterThan(0);
    expect(metrics.blocks).toBeLessThan(SCENE_COUNT);
    expect(metrics.average).toBeLessThanOrEqual(AVERAGE_INTERVAL_MS);
  });
});
