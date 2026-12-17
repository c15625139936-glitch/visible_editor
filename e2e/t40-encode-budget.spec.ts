/**
 * T40-c 编码预算：**真 VideoEncoder**，不再用 PNG 代账。
 *
 * T40 的三轮九跑证明 `renderFrame`（绘制 + `toDataURL`）的数字与元素数不单调，
 * 而 T40-b 的 `renderFrameRaw` 又只量了绘制。两者都不是导出路径的成本：
 * 真实导出走 WebCodecs `VideoEncoder` + `webm-muxer`，逐帧 PNG 从不发生。
 *
 * 本刀只做**采样**，不设判据：编码吞吐与机器、后端（软编 vp8 / 硬编）强相关，
 * 先在同一页面里跑出三轮数据，判据数值（帧预算里编码能占多少）由读数定，写进派发书与台账，
 * 不在这里先猜一个数再把读数往它上面凑。
 *
 * 断言只钉「采样确实发生了」：越界、零帧、零字节一律红。
 * 目标分辨率为两档：1080p（EXP-02 主用例）3 轮，720p 1 轮作对照。
 *
 * T40-d（判据落码）：读数已定，本文件从"只采样"升级为"采样 + 判据"：
 * - **热态中位 ≤ 帧预算一半（16.6ms）**：读数 5.55ms（17%）留约 3 倍余量，所以这条现在不会红，
 *   它的作用是在回归里抓「编码路径突然变慢」；
 * - **冷启动首轮不进判据**（含 codec 初始化 + 首关键帧，读数 59.51ms），但必须打出来——
 *   它就是真导出第一帧的体感；
 * - **跨分辨率成本比：撤回**（`fix2`）。首版拿它当"像素吞吐近线性"的可信度护栏，
 *   实测被数据反驳：1080p 中位 3.78ms、720p 中位 7.91ms，720p 反而更贵，三轮间还在
 *   1.95→10.68→7.91 之间跳。720p 单帧只有 ~2ms，与 flush 间隔/GC 噪声同量级；
 *   且它在 1080p 之后跑，继承同一页的编码器与内存状态。**跨分辨率比值在这个 harness 里
 *   不是性能信号，是排班顺序信号**，所以只记录、不断言。
 */
import { expect, test } from "@playwright/test";

import { EXPORT_BITRATE, EXPORT_FPS, frameBudgetMs } from "@repo/renderer";
import { FRAME_HARNESS_URL } from "./env.ts";
import { makeFrameBudgetDoc } from "./frame-budget-doc.ts";

const WIDTH = 1920;
const HEIGHT = 1080;
const WIDE_WIDTH = 1280;
const WIDE_HEIGHT = 720;
// 帧率/码率从 @repo/renderer 取（唯一来源）：此前这里是"与播放页同值"的人眼约定，
// 一旦播放页改了，判据会静默量另一条路。
const FPS = EXPORT_FPS;
const BITRATE = EXPORT_BITRATE;
const COUNT = 90;
const DISTINCT = 12;
const ROUNDS = 3;
/**
 * 720p 也跑 3 轮（首版只跑 1 轮，是本线首跑红的直接原因）。
 *
 * 拿「1080p 三轮中位」去比「720p 单轮」，是**热态比冷态**：单轮里含 codec 初始化 + 首关键帧，
 * 本来就更贵。首跑读数 ratio=1.47（期望 2.0–3.0）不是在报性能问题，是在报口径错配。
 * 两边都取三轮中位，比值才对得上像素比。
 */
const WIDE_ROUNDS = 3;
/** 与播放页 `EXPORT_BITRATE` / `EXPORT_FPS` 同值：这里量的是真导出那条路 */
const ELEMENT_COUNT = Number(process.env["FRAME_BUDGET_ELEMENTS"] ?? 60);
const FRAME_BUDGET_MS = frameBudgetMs(FPS);
/**
 * T40-e 判据：热态**最好一轮**不得超过帧预算的一半。
 *
 * 上一版判的是"热态中位"，而中位在用户机上会被**与本测试无关的负载**顶过去：
 * 同一台机器多挂一个 dev、Chrome 多开两个标签，实测就有过"全量里 8.7s 红、单独跑 3.1s 过、
 * 随后两轮又绿"——那量的是机器忙不忙，不是编码路径快不快。
 *
 * 换成最好一轮的依据是它的**方向性**：负载只会让某些轮次变慢，绝不会让它们变快。
 * 所以 N 轮里最快那一轮近似"这台机器此刻的能力下界"，它破线才是"编码路径突然变慢"。
 * 中位与最好值之比照旧打印（`jitter`），>3 只是"这一轮机器很忙"的信号，不判红。
 */
const HOT_BEST_LIMIT_MS = FRAME_BUDGET_MS / 2;

interface EncodeRound {
  readonly frames: number;
  readonly chunks: number;
  readonly bytes: number;
  readonly encodeMs: number;
  readonly perFrameMs: number;
  readonly queuePeak: number;
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? Number.NaN;
}

test.describe("编码预算（T40-c 真编码采样）", () => {
  test.setTimeout(300_000);

  test(`1080p+720p / ${String(ELEMENT_COUNT)} 元素 / vp8 ${String(BITRATE / 1_000_000)}Mbps @${String(FPS)}fps`, async ({ page }) => {
    await page.goto(FRAME_HARNESS_URL);
    await page.waitForFunction(() => {
      const api = (window as unknown as { __frameHarness?: { status?: string } }).__frameHarness;
      return api?.status === "ready";
    });

    const doc = makeFrameBudgetDoc({
      elements: ELEMENT_COUNT,
      id: "t40-encode-budget",
      title: `T40 编码预算 ${String(ELEMENT_COUNT)} 元素`,
    });

    const result = await page.evaluate(
      async (input: {
        doc: unknown;
        width: number;
        height: number;
        wideWidth: number;
        wideHeight: number;
        fps: number;
        bitrate: number;
        count: number;
        distinct: number;
        rounds: number;
        wideRounds: number;
      }): Promise<{ rounds1080: EncodeRound[]; rounds720: EncodeRound[] }> => {
        const api = (window as unknown as {
          __frameHarness?: {
            encodeFrames?: (options: unknown) => Promise<EncodeRound>;
          };
        }).__frameHarness;
        if (api?.encodeFrames === undefined) {
          throw new Error("harness 未导出 encodeFrames：T40-c 的 harness 改动没生效（需 build:harness + 重启 5175）");
        }
        const encode = api.encodeFrames;
        const run = async (width: number, height: number, rounds: number): Promise<EncodeRound[]> => {
          const rows: EncodeRound[] = [];
          for (let round = 0; round < rounds; round += 1) {
            rows.push(
              await encode({
                doc: input.doc,
                width,
                height,
                fps: input.fps,
                count: input.count,
                bitrate: input.bitrate,
                distinct: input.distinct,
                dpr: 1,
              }),
            );
          }
          return rows;
        };
        return {
          rounds1080: await run(input.width, input.height, input.rounds),
          rounds720: await run(input.wideWidth, input.wideHeight, input.wideRounds),
        };
      },
      {
        doc,
        width: WIDTH,
        height: HEIGHT,
        wideWidth: WIDE_WIDTH,
        wideHeight: WIDE_HEIGHT,
        fps: FPS,
        bitrate: BITRATE,
        count: COUNT,
        distinct: DISTINCT,
        rounds: ROUNDS,
        wideRounds: WIDE_ROUNDS,
      },
    );

    const p1080 = result.rounds1080.map((row) => row.perFrameMs);
    const middle = median(p1080);
    const first = result.rounds1080[0];
    const p720 = result.rounds720.map((row) => row.perFrameMs);
    const middle720 = median(p720);
    const first720 = result.rounds720[0];

    console.log(
      `[T40-encode] ${String(ELEMENT_COUNT)} 元素 ${String(WIDTH)}x${String(HEIGHT)} vp8@${String(BITRATE)} ` +
        `perFrame=${p1080.map((value) => value.toFixed(2)).join("/")} 中位=${middle.toFixed(2)}ms ` +
        `帧预算占位=${(middle / (1000 / FPS) * 100).toFixed(0)}% ` +
        `chunks=${String(first?.chunks ?? 0)}/${String(COUNT)} ` +
        `bytes/frame=${((first?.bytes ?? 0) / COUNT / 1024).toFixed(1)}KiB queuePeak=${String(first?.queuePeak ?? 0)}`,
    );
    console.log(
      `[T40-encode-720] perFrame=${p720.map((value) => value.toFixed(2)).join("/")} 中位=${middle720.toFixed(2)}ms ` +
        `帧预算占位=${((middle720 / FRAME_BUDGET_MS) * 100).toFixed(0)}% ` +
        `bytes/frame=${((first720?.bytes ?? 0) / COUNT / 1024).toFixed(1)}KiB queuePeak=${String(first720?.queuePeak ?? 0)}`,
    );

    expect(result.rounds1080).toHaveLength(ROUNDS);
    expect(result.rounds1080.every((row) => row.frames === COUNT), "帧数没跑满：采样没真跑").toBe(true);
    expect(result.rounds1080.every((row) => row.chunks > 0 && row.bytes > 0), "编码器没吐数据").toBe(true);
    expect(result.rounds1080.every((row) => row.perFrameMs > 0), "某轮单帧成本为 0：计时单位不对").toBe(true);
    expect(result.rounds720).toHaveLength(WIDE_ROUNDS);
    expect(result.rounds720.every((row) => row.frames === COUNT), "720p 帧数没跑满：对照没真跑").toBe(true);
    expect(
      middle,
      "单帧编码成本超过整帧预算 33.3ms——这是采样失效的护栏（编码器根本没跑）",
    ).toBeLessThanOrEqual(FRAME_BUDGET_MS);

    console.log(
      `[T40-encode-cold] 1080p 首轮 ${(first?.perFrameMs ?? 0).toFixed(2)}ms / ` +
        `720p 首轮 ${(first720?.perFrameMs ?? 0).toFixed(2)}ms（含 codec 初始化，不进判据，只留读数）`,
    );

    // T40-e 判据：热态最好一轮 ≤ 帧预算一半（见文件头 HOT_BEST_LIMIT_MS 的注释）。
    // 读数 5.55ms（17%）留 3 倍余量——它不负责"卡住现在的性能"，负责在回归里抓「编码路径突然变慢」。
    const best = Math.min(...p1080);
    expect(
      best,
      `热态最快一轮单帧编码 ${best.toFixed(2)}ms 超过帧预算一半 ${HOT_BEST_LIMIT_MS.toFixed(1)}ms（T40-e 判据）`,
    ).toBeLessThanOrEqual(HOT_BEST_LIMIT_MS);

    // 抖动带：只记录。中位/最好 > 3 表示这一轮机器被别的东西占了，读数不可当性能结论用。
    console.log(
      `[T40-encode-jitter] 中位 ${middle.toFixed(2)}ms / 最好 ${best.toFixed(2)}ms = ${(middle / best).toFixed(2)}` +
        (middle / best > 3 ? "（这一轮机器很忙：只告警，不判红）" : ""),
    );

    // 跨分辨率比值**只记录、不断言**（见文件头第 3 条）：720p 单帧 ~2ms 与噪声同量级，
    // 又在 1080p 之后跑、继承同页状态，这个比值量的是排班而不是像素吞吐。
    console.log(
      `[T40-encode-ref] 1080p/720p 中位成本比 ${(middle / middle720).toFixed(2)}（仅记录：720p 单帧 ${middle720.toFixed(2)}ms 与噪声同量级）`,
    );
    expect(middle720, "720p 中位为 0：对照没真跑").toBeGreaterThan(0);
  });
});
