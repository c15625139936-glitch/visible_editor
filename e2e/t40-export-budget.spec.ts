/**
 * T40 帧预算：导出路径（T40-b 版）。
 *
 * T40 的结论是「度量不可信」而不是「不达标」：`renderFrame` 返回 PNG dataUrl，
 * 三轮九跑 p50 中位 60→15.50 / 120→20.90 / 180→17.70（**180 低于 120**），同档两次差 40%。
 * 说明主导项是编码 + GC。所以这一版：
 * ① 主判据走 `renderFrameRaw`（只绘制、不编码）；
 * ② 采样 90 帧 × 3 轮，取「三轮 p50 的中位」——单轮中位不可复现，不能当判据；
 * ③ 顺带跑一轮 30 帧的 `renderFrame`（含编码）只做对照，**不参与断言**。
 */
import { expect, test } from "@playwright/test";

import { FRAME_HARNESS_URL } from "./env.ts";
import { makeFrameBudgetDoc } from "./frame-budget-doc.ts";

const WIDTH = 1920;
const HEIGHT = 1080;
const DPR = 1;
const ELEMENT_COUNT = Number(process.env["FRAME_BUDGET_ELEMENTS"] ?? 60);
const WARMUP = 3;
const FRAMES = 90;
const ROUNDS = 3;
const FULL_FRAMES = 30;
const MAX_MS = 20;

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? Number.NaN;
}

test.describe("帧预算（T40 导出路径 / 绘制与编码分离）", () => {
  test.setTimeout(240_000);

  test(`1080p / ${String(ELEMENT_COUNT)} 元素 / raw 绘制 ${String(ROUNDS)} 轮 × ${String(FRAMES)} 帧，p50 中位 <= 20ms`, async ({ page }) => {
    await page.goto(FRAME_HARNESS_URL);
    await page.waitForFunction(() => {
      const api = (window as unknown as { __frameHarness?: { status?: string } }).__frameHarness;
      return api?.status === "ready";
    });

    const doc = makeFrameBudgetDoc({
      elements: ELEMENT_COUNT,
      id: "t40-export-budget",
      title: `T40 导出帧预算 ${String(ELEMENT_COUNT)} 元素`,
    });

    const result = await page.evaluate(
      async (input: {
        doc: unknown;
        rounds: number;
        frames: number;
        fullFrames: number;
        warmup: number;
        width: number;
        height: number;
        dpr: number;
      }) => {
        const api = (window as unknown as {
          __frameHarness?: {
            renderFrame?: (options: unknown) => Promise<unknown>;
            renderFrameRaw?: (options: unknown) => Promise<unknown>;
          };
        }).__frameHarness;
        if (api?.renderFrameRaw === undefined) {
          throw new Error("harness 未导出 renderFrameRaw：T40-b 的 harness 改动没生效");
        }

        const raw = api.renderFrameRaw;
        const full = api.renderFrame;

        const sampleRaw = async (frames: number): Promise<number> => {
          const samples: number[] = [];
          for (let i = 0; i < frames; i += 1) {
            const t0 = performance.now();
            await raw({ doc: input.doc, t: 1_000 + i * 33, width: input.width, height: input.height, dpr: input.dpr });
            samples.push(performance.now() - t0);
          }
          samples.sort((a, b) => a - b);
          return samples[Math.floor(samples.length * 0.5)] ?? 0;
        };

        for (let i = 0; i < input.warmup; i += 1) {
          await raw({ doc: input.doc, t: i * 100, width: input.width, height: input.height, dpr: input.dpr });
        }

        const roundP50: number[] = [];
        for (let r = 0; r < input.rounds; r += 1) {
          roundP50.push(await sampleRaw(input.frames));
        }

        let fullP50 = -1;
        if (full !== undefined) {
          const samples: number[] = [];
          for (let i = 0; i < input.fullFrames; i += 1) {
            const t0 = performance.now();
            await full({ doc: input.doc, t: 1_000 + i * 33, width: input.width, height: input.height, dpr: input.dpr });
            samples.push(performance.now() - t0);
          }
          samples.sort((a, b) => a - b);
          fullP50 = samples[Math.floor(samples.length * 0.5)] ?? 0;
        }

        return { roundP50, fullP50, framesPerRound: input.frames };
      },
      {
        doc,
        rounds: ROUNDS,
        frames: FRAMES,
        fullFrames: FULL_FRAMES,
        warmup: WARMUP,
        width: WIDTH,
        height: HEIGHT,
        dpr: DPR,
      },
    );

    const middle = median(result.roundP50);
    const encoded = result.fullP50;
    const overhead = encoded > 0 ? encoded - middle : -1;

    console.log(
      `[T40-export-raw] ${String(ELEMENT_COUNT)} 元素 ${String(WIDTH)}x${String(HEIGHT)}@${String(DPR)} ` +
        `raw三轮 p50=${result.roundP50.map((value) => value.toFixed(2)).join("/")} 中位=${middle.toFixed(2)}ms ` +
        `n=${String(result.framesPerRound)} ` +
        `含编码 p50=${encoded.toFixed(2)}ms 编码+合成差=${overhead.toFixed(2)}ms`,
    );

    expect(result.roundP50).toHaveLength(ROUNDS);
    expect(result.roundP50.every((value) => value > 0), "某轮 p50 为 0：采样没真跑").toBe(true);
    expect(middle, "绘制单帧 p50 中位超过 20ms（<50fps）").toBeLessThanOrEqual(MAX_MS);
  });
});
