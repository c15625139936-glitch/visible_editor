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

const WIDTH = 1920;
const HEIGHT = 1080;
const ELEMENT_COUNT = 180;
const SAMPLE_FRAMES = 150;
/** 网格行数必须由元素数推导：写死 6 行时 180 元素会把 y 推到 2.85（schema 校验 transform 分量 <=1，本刀实测） */
const GRID_COLS = 10;
const GRID_ROWS = Math.ceil(ELEMENT_COUNT / GRID_COLS);
const MIN_FPS = Number(process.env["FRAME_BUDGET_MIN_FPS"] ?? 50);

/** 场景时长必须 >= 最后一个元素的 start + duration：schema 校验元素区间不越界（本刀实测） */
function makeDoc(): unknown {
  const elements = Array.from({ length: ELEMENT_COUNT }, (_unused, i) => {
    const col = i % GRID_COLS;
    const row = Math.floor(i / GRID_COLS);
    const base = {
      id: `e${String(i)}`,
      transform: { x: col / GRID_COLS + 0.005, y: row / GRID_ROWS + 0.005, width: 0.08, height: 0.04 },
      timing: { start: i * 10, duration: 6_000 },
    };
    return i % 2 === 0
      ? { ...base, type: "text", text: `元素 ${String(i)}`, style: { fontSize: 18, color: "#111111" } }
      : { ...base, type: "shape", shape: "rect", fill: "#3B82F6" };
  });

  return {
    version: 1,
    id: "t40-frame-budget",
    title: "T40 帧预算 60 元素",
    canvas: { width: WIDTH, height: HEIGHT, background: "#F7F7F7", fps: 30 },
    scenes: [{ id: "s1", name: "S1", duration: 12_000, background: "#F7F7F7", elements }],
  };
}

const DOC_PARAM = Buffer.from(JSON.stringify(makeDoc()), "utf8").toString("base64url");

test.describe("帧预算（T40 显示路径）", () => {
  test.setTimeout(60_000);

  test(`1080p / ${String(ELEMENT_COUNT)} 元素 / 胶片播放：不掉帧、t 真在走、无超预算长帧`, async ({ page }) => {
    page.on("pageerror", (err) => {
      console.log(`[pageerror] ${err.message}`);
    });
    // 180 档的 doc 比 60 档长约 3 倍：先把 URL 长度打出来，再看 goto 能不能过
    console.log(`[url-len] ${String(DOC_PARAM.length)}`);
    const response = await page.goto(`${PLAYER_URL}/?doc=${DOC_PARAM}`, { waitUntil: "domcontentloaded" });
    console.log(`[goto] status=${String(response?.status() ?? "null")}`);

    const body = await page.evaluate(() => document.body.innerText);
    expect(body, "播放页 body 没有 scene=1/1：页面没渲染出播放器").toContain("scene=1/1");

    await page.locator('[data-role="player-mode-film"]').click();
    await expect(page.locator('[data-role="player-play"]')).toBeEnabled();
    await page.locator('[data-role="player-play"]').click();

    const sample = await page.evaluate(async (frames: number) => {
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
    }, SAMPLE_FRAMES);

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
