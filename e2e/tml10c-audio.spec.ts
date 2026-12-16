/**
 * TML-10c：在真编辑器里改音频条 —— 拖起点、右键删、Ctrl+z 回原样。
 *
 * 走 5273 的编辑器页（`?doc=` 内联快照），因为这一刀要验的是「意图 → 命令 → doc → 轴重绘」
 * 整条链路，不是意图本身（意图在 `intent-commands.test.ts` 已穷举）。
 *
 * 本 spec 只覆盖「拖整体 + 右键删」。左右缘 trim **不是**缺口：`Timeline.tsx` 给所有
 * `draggable` 块（元素 / 音频）都挂了 `timeline-trim` 手柄，`TML-10c` 当初据
 * 「手柄只发场景块」判断"trim 手势未开"是读错了代码（`timeline-trim` 计数里本就含元素与音频）。
 * trim 的两条路径由 `tml10c2-trim.spec.ts` 承接。
 */
import { expect, test } from "@playwright/test";

const SCENE_MS = 4000;
const CUE_ONE = { id: "cue-1", src: "https://example.org/a.wav", start: 0, duration: 800 };
const CUE_TWO = { id: "cue-2", src: "https://example.org/b.wav", start: 2000, duration: 1000 };

const AUDIO_BLOCK = (id: string): string =>
  `[data-role="timeline-block"][data-kind="audio"][data-audio-id="${id}"]`;

function encodeDoc(doc: unknown): string {
  return Buffer.from(JSON.stringify(doc), "utf8").toString("base64url");
}

function makeDoc(): unknown {
  return {
    version: 1,
    id: "tml10c",
    title: "TML-10c 音频条写回",
    canvas: { width: 640, height: 360, background: "#FFFFFF", fps: 30 },
    scenes: [
      {
        id: "s0",
        name: "S1",
        duration: SCENE_MS,
        background: "#FFFFFF",
        audio: [CUE_ONE, CUE_TWO],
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
            timing: { start: 0, duration: SCENE_MS },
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

async function leftPxOf(page: import("@playwright/test").Page, selector: string): Promise<number> {
  return page
    .locator(selector)
    .evaluate((element) => Number.parseFloat((element as HTMLElement).style.left));
}

test("TML-10c 拖音频条起点后落库，Ctrl+z 回原位", async ({ page }) => {
  await page.goto(`/?doc=${encodeDoc(makeDoc())}`);
  await expect(page.locator(AUDIO_BLOCK("cue-2"))).toBeVisible({ timeout: 20_000 });

  const before = await leftPxOf(page, AUDIO_BLOCK("cue-2"));
  // 音频块整行可拖：从块体中部按下，向左拖 40px（0.08 px/ms ≈ 500ms）
  const box = await page.locator(AUDIO_BLOCK("cue-2")).boundingBox();
  expect(box, "音频块必须有可测几何").not.toBeNull();
  const midY = (box?.y ?? 0) + (box?.height ?? 0) / 2;
  await page.mouse.move((box?.x ?? 0) + (box?.width ?? 0) / 2, midY);
  await page.mouse.down();
  await page.mouse.move((box?.x ?? 0) + (box?.width ?? 0) / 2 - 40, midY, { steps: 8 });
  await page.mouse.up();

  await expect
    .poll(async () => leftPxOf(page, AUDIO_BLOCK("cue-2")), { timeout: 10_000 })
    .toBeLessThan(before - 20);
  // 一次拖动只该产生一条历史：撤销一次就该回到原 px
  await page.keyboard.press("Control+z");
  await expect
    .poll(async () => Math.abs((await leftPxOf(page, AUDIO_BLOCK("cue-2"))) - before), {
      timeout: 10_000,
    })
    .toBeLessThanOrEqual(1);
  // 不该出现命令错误横幅（越界/契约错都会在这里露脸）
  await expect(page.locator('[data-role="command-error"]')).toHaveCount(0);
});

test("TML-10c 右键音频条删除，Ctrl+z 还原（含原位置）", async ({ page }) => {
  await page.goto(`/?doc=${encodeDoc(makeDoc())}`);
  await expect(page.locator(AUDIO_BLOCK("cue-1"))).toBeVisible({ timeout: 20_000 });
  const before = await leftPxOf(page, AUDIO_BLOCK("cue-1"));
  const countBefore = await page.locator('[data-role="timeline-block"][data-kind="audio"]').count();
  expect(countBefore).toBe(2);

  await page.locator(AUDIO_BLOCK("cue-1")).click({ button: "right" });

  await expect(page.locator(AUDIO_BLOCK("cue-1"))).toHaveCount(0, { timeout: 10_000 });
  await expect(page.locator('[data-role="timeline-block"][data-kind="audio"]')).toHaveCount(1);

  await page.keyboard.press("Control+z");
  await expect(page.locator(AUDIO_BLOCK("cue-1"))).toHaveCount(1, { timeout: 10_000 });
  await expect
    .poll(async () => Math.abs((await leftPxOf(page, AUDIO_BLOCK("cue-1"))) - before), {
      timeout: 10_000,
    })
    .toBeLessThanOrEqual(1);
  await expect(page.locator('[data-role="command-error"]')).toHaveCount(0);
});
