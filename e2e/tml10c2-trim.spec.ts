/**
 * TML-10c2：元素与音频块的**左右缘 trim** 在真编辑器里走通。
 *
 * 背景订正：`TML-10c` 曾据「`timeline-trim` 只发给场景块」判定 trim 手势未开，
 * 那条判断是错的——`Timeline.tsx` 早就给所有 `draggable` 块（元素 / 音频）挂了
 * 左右两个手柄，`timeline-trim` 计数里包含它们。所以本 spec 不需要任何产品改动，
 * 只需把从未被 e2e 触达过的两条路径补上：
 *
 * 1. **音频右缘 trim-end**：`audio.trim` 单条命令；
 * 2. **音频左缘 trim-start**：`audio.move` + `audio.trim` **两条**，必须合并成一次 commit
 *    ——所以「Ctrl+z 一次就把起点和时长都还原」是本条最关键的断言；
 * 3. **元素右缘 trim-end**：`element.patch timing.duration`，这是它第一次有 e2e。
 */
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

const SCENE_MS = 6000;
const CUE_TWO = { id: "cue-2", src: "https://example.org/b.wav", start: 2000, duration: 1000 };
const ELEMENT_TIMING = { start: 500, duration: 2000 };

const AUDIO_BLOCK = (id: string): string =>
  `[data-role="timeline-block"][data-kind="audio"][data-audio-id="${id}"]`;
const ELEMENT_BLOCK = '[data-role="timeline-block"][data-kind="element"]';

function encodeDoc(doc: unknown): string {
  return Buffer.from(JSON.stringify(doc), "utf8").toString("base64url");
}

function makeDoc(): unknown {
  return {
    version: 1,
    id: "tml10c2",
    title: "TML-10c2 trim 手势",
    canvas: { width: 640, height: 360, background: "#FFFFFF", fps: 30 },
    scenes: [
      {
        id: "s0",
        name: "S1",
        duration: SCENE_MS,
        background: "#FFFFFF",
        audio: [CUE_TWO],
        animations: [],
        elements: [
          {
            id: "t0",
            type: "text",
            name: "标题",
            text: "标题",
            transform: { x: 0.1, y: 0.35, width: 0.6, height: 0.25, rotation: 0 },
            opacity: 1,
            zIndex: 1,
            locked: false,
            timing: ELEMENT_TIMING,
            style: {
              fontSize: 40,
              fontFamily: "system-ui",
              fontWeight: 400,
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
}

interface Metrics {
  readonly left: number;
  readonly width: number;
}

async function metricsOf(page: Page, selector: string): Promise<Metrics> {
  return page.locator(selector).evaluate((element) => {
    const style = (element as HTMLElement).style;
    return {
      left: Number.parseFloat(style.left),
      width: Number.parseFloat(style.width),
    };
  });
}

/** 抓住块右缘 / 左缘的手柄，按住后横向挪 dx 像素再松手 */
async function dragEdge(
  page: Page,
  selector: string,
  edge: "start" | "end",
  dx: number,
): Promise<void> {
  const block = await page.locator(selector).boundingBox();
  if (block === null) throw new Error(`没有 boundingBox: ${selector}`);
  const handle = await page.locator(`${selector} [data-role="timeline-trim"][data-edge="${edge}"]`).boundingBox();
  if (handle === null) throw new Error(`没有 ${edge} 手柄：${selector}`);
  const x = handle.x + handle.width / 2;
  const y = handle.y + handle.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y, { steps: 8 });
  await page.mouse.up();
}

test("TML-10c2 音频右缘拖长：时长变大，Ctrl+z 一次回原", async ({ page }) => {
  await page.goto(`/?doc=${encodeDoc(makeDoc())}`);
  await expect(page.locator(AUDIO_BLOCK("cue-2"))).toBeVisible({ timeout: 20_000 });
  const before = await metricsOf(page, AUDIO_BLOCK("cue-2"));

  // 右缘右移 40px：0.08 px/ms → 约 +500ms
  await dragEdge(page, AUDIO_BLOCK("cue-2"), "end", 40);
  await expect
    .poll(async () => (await metricsOf(page, AUDIO_BLOCK("cue-2"))).width, { timeout: 10_000 })
    .toBeGreaterThan(before.width + 20);
  // 起点不该被带动
  expect(Math.abs((await metricsOf(page, AUDIO_BLOCK("cue-2"))).left - before.left)).toBeLessThanOrEqual(1);

  await page.keyboard.press("Control+z");
  await expect
    .poll(async () => Math.abs((await metricsOf(page, AUDIO_BLOCK("cue-2"))).width - before.width), {
      timeout: 10_000,
    })
    .toBeLessThanOrEqual(1);
  await expect(page.locator('[data-role="command-error"]')).toHaveCount(0);
});

test("TML-10c2 音频左缘右移：起点后移且变窄，一次 undo 两条命令一起回原位", async ({ page }) => {
  await page.goto(`/?doc=${encodeDoc(makeDoc())}`);
  await expect(page.locator(AUDIO_BLOCK("cue-2"))).toBeVisible({ timeout: 20_000 });
  const before = await metricsOf(page, AUDIO_BLOCK("cue-2"));

  // 左缘右移 40px ≈ +500ms → start 2500、duration 500
  await dragEdge(page, AUDIO_BLOCK("cue-2"), "start", 40);
  await expect
    .poll(async () => (await metricsOf(page, AUDIO_BLOCK("cue-2"))).left, { timeout: 10_000 })
    .toBeGreaterThan(before.left + 20);
  const trimmed = await metricsOf(page, AUDIO_BLOCK("cue-2"));
  expect(trimmed.width).toBeLessThan(before.width);

  // trim-start 是两条命令（audio.move + audio.trim），一次撤销必须两条一起回
  await page.keyboard.press("Control+z");
  await expect
    .poll(async () => {
      const now = await metricsOf(page, AUDIO_BLOCK("cue-2"));
      return Math.abs(now.left - before.left) + Math.abs(now.width - before.width);
    }, { timeout: 10_000 })
    .toBeLessThanOrEqual(2);
  await expect(page.locator('[data-role="command-error"]')).toHaveCount(0);
});

test("TML-10c2 元素右缘拖长：element.patch timing.duration 第一次被 e2e 触达", async ({ page }) => {
  await page.goto(`/?doc=${encodeDoc(makeDoc())}`);
  await expect(page.locator(ELEMENT_BLOCK)).toBeVisible({ timeout: 20_000 });
  const before = await metricsOf(page, ELEMENT_BLOCK);

  await dragEdge(page, ELEMENT_BLOCK, "end", 40);
  await expect
    .poll(async () => (await metricsOf(page, ELEMENT_BLOCK)).width, { timeout: 10_000 })
    .toBeGreaterThan(before.width + 20);

  await page.keyboard.press("Control+z");
  await expect
    .poll(async () => Math.abs((await metricsOf(page, ELEMENT_BLOCK)).width - before.width), {
      timeout: 10_000,
    })
    .toBeLessThanOrEqual(1);
  await expect(page.locator('[data-role="command-error"]')).toHaveCount(0);
});
