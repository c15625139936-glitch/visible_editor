/**
 * T40 帧预算：显示路径这一列。
 *
 * 量的是播放页显示渲染——`apps/player/src/App.tsx` 文件头明确「绝不走 renderToCanvas，
 * 那是导出通路」，它直挂 `<SceneRenderer>`，DOM 合成。导出通路的 1080p 精确像素列不在本用例内。
 *
 * 三条证据必须同时成立，缺一条这个数字就会说谎：
 * ① 节奏：rAF 帧间隔 p50 <= 20ms（不低于 50fps），即没有掉帧；
 * ② 活性：采样窗口内 `t` 必须真的前进 >= 2s（180 元素档：每 10ms 起一个，1.8s 内全部进入可见） —— 一个没播放的页面 rAF 同样是 16.7ms，
 *    只有 t 在走才说明 60 个元素真的每帧在重绘；
 * ③ 超预算：`long-animation-frame` 条目数为 0（该条目单帧 >50ms 才出），这是 vsync 之外
 *    唯一能落地「单帧内部耗时」的证据。
 *
 * 仍然证明不了的：60Hz vsync 下 p50 天然贴 16.7ms，**量不出余量**；doc.canvas 1920×1080
 * 但播放页按容器缩放合成，不是 1080p 物理像素光栅化成本。
 */
import { expect, test } from "@playwright/test";

import { PLAYER_URL } from "./env.ts";
import type { Page } from "@playwright/test";
import { makeFrameBudgetDoc } from "./frame-budget-doc.ts";

const ELEMENT_COUNT = Number(process.env["FRAME_BUDGET_ELEMENTS"] ?? 180);
const SAMPLE_FRAMES = 150;
/** 冷启轮帧数（约 1s）：只用来吃掉首次编译与首帧成本，不进判据 */
const WARMUP_FRAMES = 60;
const MIN_FPS = Number(process.env["FRAME_BUDGET_MIN_FPS"] ?? 50);

const DOC_PARAM = Buffer.from(
  JSON.stringify(
    makeFrameBudgetDoc({
      elements: ELEMENT_COUNT,
      id: "t40-frame-budget",
      title: `T40 帧预算 ${String(ELEMENT_COUNT)} 元素`,
    }),
  ),
  "utf8",
).toString("base64url");

/**
 * 一轮采样：抓 frames 个 rAF 间隔、采样前后 `t`/`playing`、以及 long-animation-frame 条目。
 * 返回的 loaf 字段没进 observer 支持就保持 0，调用方自己判断 `loafSupported`。
 */
async function sampleWindow(page: Page, frames: number) {
  return page.evaluate(async (frames: number) => {
    const statsEl = document.querySelector('[data-role="player-stats"]');
    const readState = (): { t: number; playing: boolean } => {
      const text = statsEl?.textContent ?? "";
      const tMatch = /t=(\d+)/.exec(text);
      const pMatch = /playing=(\d)/.exec(text);
      return { t: tMatch ? Number(tMatch[1]) : -1, playing: pMatch ? pMatch[1] === "1" : false };
    };

    const startState = readState();

    const longFrames: number[] = [];
    let loafSupported = true;
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        longFrames.push((entry as unknown as { duration: number }).duration);
      }
    });
    try {
      observer.observe({ entryTypes: ["long-animation-frame"], buffered: false });
    } catch {
      loafSupported = false;
    }

    const stamps: number[] = [];
    await new Promise<void>((resolve) => {
      const onFrame = (t: number): void => {
        stamps.push(t);
        if (stamps.length >= frames) resolve();
        else requestAnimationFrame(onFrame);
      };
      requestAnimationFrame(onFrame);
    });
    observer.disconnect();

    const endState = readState();
    const deltas: number[] = [];
    for (let i = 1; i < stamps.length; i += 1) deltas.push(stamps[i]! - stamps[i - 1]!);
    deltas.sort((a, b) => a - b);
    const first = stamps[0] ?? 0;
    const last = stamps[stamps.length - 1] ?? 0;
    return {
      frames: stamps.length,
      spanMs: last - first,
      p50Ms: deltas[Math.floor(deltas.length * 0.5)] ?? 0,
      p95Ms: deltas[Math.floor(deltas.length * 0.95)] ?? 0,
      maxMs: deltas[deltas.length - 1] ?? 0,
      startT: startState.t,
      endT: endState.t,
      playingAtEnd: endState.playing,
      startedPlaying: startState.playing,
      loafSupported,
      longFrameCount: longFrames.length,
      longFrameMax: longFrames.length > 0 ? Math.max(...longFrames) : 0,
    };
  }, frames);
}

test.describe("帧预算（T40 显示路径）", () => {
  test.setTimeout(60_000);

  test(`1080p / ${String(ELEMENT_COUNT)} 元素 / 胶片播放：不掉帧、t 真在走、无超预算长帧`, async ({ page }) => {
    page.on("pageerror", (err) => {
      console.log(`[pageerror] ${err.message}`);
    });
    // 180 档的 doc 长约 45.8KB：`?doc=` 会撞 dev server 的 16KB 请求行上限（431），
    // 所以走 `#doc=` —— fragment 不进请求行。先把长度打出来，读数比断言先说话。
    console.log(`[frag-len] ${String(DOC_PARAM.length)}`);
    const response = await page.goto(`${PLAYER_URL}/#doc=${DOC_PARAM}`, { waitUntil: "domcontentloaded" });
    console.log(`[goto] status=${String(response?.status() ?? "null")}`);

    const body = await page.evaluate(() => document.body.innerText);
    expect(body, "播放页 body 没有 scene=1/1：页面没渲染出播放器").toContain("scene=1/1");

    await page.locator('[data-role="player-mode-film"]').click();
    await expect(page.locator('[data-role="player-play"]')).toBeEnabled();
    await page.locator('[data-role="player-play"]').click();

    // 冷启轮：dev server 首次编译、首帧光栅化、GC 都落在这一轮，**只记录不进判据**
    // （与 T40-encode-cold 同口径：冷数据单独列，判据只吃热态）
    const warm = await sampleWindow(page, WARMUP_FRAMES);
    console.log(
      `[T40-warm] 冷启轮 p50=${warm.p50Ms.toFixed(2)}ms max=${warm.maxMs.toFixed(2)}ms ` +
        `loaf=${warm.longFrameCount}/${warm.longFrameMax.toFixed(0)}ms（只记录，不进判据）`,
    );

    const sample = await sampleWindow(page, SAMPLE_FRAMES);
    const fps = 1_000 / sample.p50Ms;
    console.log(
      `[T40] 显示路径 p50=${sample.p50Ms.toFixed(2)}ms (${fps.toFixed(1)}fps) p95=${sample.p95Ms.toFixed(2)}ms ` +
        `max=${sample.maxMs.toFixed(2)}ms span=${sample.spanMs.toFixed(0)}ms ` +
        `t:${sample.startT}->${sample.endT}(${sample.endT - sample.startT}ms) playing=${sample.playingAtEnd ? 1 : 0} ` +
        `loaf=${sample.longFrameCount}/${sample.longFrameMax.toFixed(0)}ms supported=${sample.loafSupported ? 1 : 0}`,
    );

    expect(sample.spanMs, "采样窗口必须覆盖 >=2s 的真实播放").toBeGreaterThan(2_000);
    expect(sample.startT, "采样开始时拿不到 t：stats 文案格式变了").toBeGreaterThanOrEqual(0);
    expect(
      sample.endT - sample.startT,
      "采样窗口内 t 没有前进 >=2s：60fps 只是空转的 vsync，不能算通过",
    ).toBeGreaterThanOrEqual(2_000);
    expect(fps, "帧间隔 p50 低于 50fps").toBeGreaterThanOrEqual(MIN_FPS);
    expect(sample.loafSupported, "需要支持 long-animation-frame 的 Chromium").toBe(true);
    expect(sample.longFrameCount, "出现了单帧 >50ms 的超预算长帧").toBe(0);
  });
});
