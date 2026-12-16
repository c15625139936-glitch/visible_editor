/**
 * T40 帧预算：导出路径这一列（`renderToCanvas` → SVG foreignObject → canvas）。
 *
 * 为什么必须单开一列：显示路径是 DOM 合成、且被 60Hz vsync 封顶（60 档与 180 档 p50 都是
 * 16.70ms，量不出余量）；这里是按 width/height/dpr 精确绘制 1080p 物理像素，
 * **不会被 vsync 封顶**，才能回答“还有多少余量”。
 *
 * 口径说明：`renderFrame` 返回 dataUrl（PNG 编码），故本数字 = 绘制 + PNG 编码，
 * 略高于导出纯绘制开销。判据取「单帧 p50 <= 20ms」（= ≥50fps 的等价值），p95 一并记录。
 */
import { expect, test } from "@playwright/test";

import { FRAME_HARNESS_URL } from "./env.ts";

const WIDTH = 1920;
const HEIGHT = 1080;
const DPR = 1;
// 判据原文是「1080p 60 元素 >=50fps」，180 是找拐点的压力档：两档都跑，数字才算对齐口径
const ELEMENT_COUNT = Number(process.env["FRAME_BUDGET_ELEMENTS"] ?? 60);
const GRID_COLS = 10;
const GRID_ROWS = Math.ceil(ELEMENT_COUNT / GRID_COLS);
const WARMUP = 3;
const FRAMES = 30;
const MAX_MS = 20;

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
    id: "t40-export-budget",
    title: "T40 导出帧预算 180 元素",
    canvas: { width: WIDTH, height: HEIGHT, background: "#F7F7F7", fps: 30 },
    scenes: [{ id: "s1", name: "S1", duration: 12_000, background: "#F7F7F7", elements }],
  };
}

test.describe("帧预算（T40 导出路径）", () => {
  test.setTimeout(180_000);

  test(`1080p / ${String(ELEMENT_COUNT)} 元素 / renderToCanvas 单帧 p50 <= 20ms`, async ({ page }) => {
    await page.goto(FRAME_HARNESS_URL);
    // 契约：页面加载完成后 __frameHarness.status === "ready"，renderFrame 由打包入口注入
    await page.waitForFunction(() => {
      const api = (window as unknown as { __frameHarness?: { status?: string } }).__frameHarness;
      return api?.status === "ready";
    });

    const doc = makeDoc();
    const result = await page.evaluate(
      async (input: { doc: unknown; frames: number; warmup: number; width: number; height: number; dpr: number }) => {
        const api = (window as unknown as {
          __frameHarness?: { renderFrame?: (options: unknown) => Promise<unknown> };
        }).__frameHarness;
        if (api?.renderFrame === undefined) throw new Error("harness 未导出 renderFrame");

        for (let i = 0; i < input.warmup; i += 1) {
          await api.renderFrame({ doc: input.doc, t: i * 100, width: input.width, height: input.height, dpr: input.dpr });
        }
        const samples: number[] = [];
        for (let i = 0; i < input.frames; i += 1) {
          const t0 = performance.now();
          await api.renderFrame({
            doc: input.doc,
            t: 1_000 + i * 33,
            width: input.width,
            height: input.height,
            dpr: input.dpr,
          });
          samples.push(performance.now() - t0);
        }
        samples.sort((a, b) => a - b);
        return {
          count: samples.length,
          p50: samples[Math.floor(samples.length * 0.5)] ?? 0,
          p95: samples[Math.floor(samples.length * 0.95)] ?? 0,
          max: samples[samples.length - 1] ?? 0,
        };
      },
      { doc, frames: FRAMES, warmup: WARMUP, width: WIDTH, height: HEIGHT, dpr: DPR },
    );

    console.log(
      `[T40-export] ${String(ELEMENT_COUNT)} 元素 ${String(WIDTH)}x${String(HEIGHT)}@${String(DPR)} ` +
        `p50=${result.p50.toFixed(2)}ms p95=${result.p95.toFixed(2)}ms max=${result.max.toFixed(2)}ms n=${String(result.count)}`,
    );
    expect(result.count).toBe(FRAMES);
    expect(result.p50, "导出单帧 p50 超过 20ms（<50fps）").toBeLessThanOrEqual(MAX_MS);
  });
});
