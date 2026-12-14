/**
 * T39-b2：同一帧，播放页宿主 vs renderToCanvas 离屏（P5 像素判据）。
 *
 * 两条通路本来就不共用绘制代码：播放页直挂 `<SceneRenderer>`（DOM 合成），
 * 导出走 `<SceneRenderer>` → SVG foreignObject → canvas。本用例把两条通路
 * 摆到同一个 t、同一个 640×360 档上逐像素比，容差只吸收抗锯齿，不吸收"画错了"。
 *
 * 判据取值理由：
 * - threshold 0.1：pixelmatch 的色彩容差，吸收亚像素/字体抗锯齿的单通道差异；
 * - 差异像素比 ≤ 5%：文字边缘总会有几百像素不同的地方，这是抗锯齿不是错位；
 *   一旦出现"少画一个元素"或"坐标偏了"，比例会直接跳到 30% 以上。
 */
import { expect, test } from "@playwright/test";
import { PNG } from "pngjs";
import pixelmatch from "pixelmatch";

const HARNESS_URL = "http://localhost:5175/fixtures/frame-harness.html";
const PLAYER_URL = "http://localhost:5174";

const WIDTH = 640;
const HEIGHT = 360;
const TARGET_T = 500;
/** 差异像素比上限（见文件头判据取值理由） */
const MAX_DIFF_RATIO = 0.05;

interface FrameApi {
  renderFrame(options: {
    doc: unknown;
    t: number;
    width?: number;
    height?: number;
    dpr?: number;
  }): Promise<{ dataUrl: string; width: number; height: number; t: number; visible: number }>;
}

function makeDoc(): unknown {
  return {
    version: 1,
    id: "t39b2-parity",
    title: "T39-b2 同帧比对",
    canvas: { width: WIDTH, height: HEIGHT, background: "#F7F7F7", fps: 30 },
    scenes: [
      {
        id: "s1",
        name: "S1",
        duration: 1000,
        background: "#F7F7F7",
        elements: [
          {
            id: "t1",
            type: "text",
            name: "标题",
            text: "同帧一致",
            transform: { x: 0.1, y: 0.2, width: 0.5, height: 0.2, rotation: 0 },
            opacity: 0.9,
            zIndex: 1,
            locked: false,
            timing: { start: 0, duration: 1000 },
            style: {
              fontSize: 40,
              fontFamily: "system-ui",
              fontWeight: 600,
              color: "#111111",
              align: "left",
              lineHeight: 1.4,
              letterSpacing: 0,
            },
          },
          {
            id: "t2",
            type: "text",
            name: "副标题",
            text: "第二层",
            transform: { x: 0.55, y: 0.6, width: 0.35, height: 0.15, rotation: 0 },
            opacity: 1,
            zIndex: 2,
            locked: false,
            timing: { start: 200, duration: 600 },
            style: {
              fontSize: 24,
              fontFamily: "system-ui",
              fontWeight: 400,
              color: "#2F6FEB",
              align: "center",
              lineHeight: 1.2,
              letterSpacing: 1,
            },
          },
        ],
        audio: [],
        animations: [
          {
            targetId: "t1",
            property: "x",
            keyframes: [
              { t: 0, value: 0.1, easing: "easeOut" },
              { t: 1000, value: 0.5, easing: "linear" },
            ],
          },
        ],
      },
    ],
  };
}

function encodeDoc(doc: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(doc));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/u, "");
}

test.describe("T39-b2 同帧像素一致", () => {
  test("播放页与离屏导出在 t=500 像素一致", async ({ page }) => {
    const doc = makeDoc();

    await page.goto(HARNESS_URL);
    await page.waitForFunction(() => window.__frameHarness?.status === "ready");
    const frame = await page.evaluate(
      async ({ payload, t }) => {
        const api = (window as unknown as { __frameHarness: FrameApi }).__frameHarness;
        return api.renderFrame({ doc: payload, t, width: 640, height: 360, dpr: 1 });
      },
      { payload: doc, t: TARGET_T },
    );
    expect(frame.width).toBe(WIDTH);
    expect(frame.height).toBe(HEIGHT);
    expect(frame.visible).toBe(2);

    await page.goto(`${PLAYER_URL}/?doc=${encodeDoc(doc)}&t=${String(TARGET_T)}`);
    const stage = page.locator('[data-role="player-stage"] > *').first();
    await expect(stage).toBeVisible();
    const box = await stage.boundingBox();
    expect(box).not.toBeNull();
    expect(Math.round(box?.width ?? -1)).toBe(WIDTH);
    expect(Math.round(box?.height ?? -1)).toBe(HEIGHT);
    const playerPng = await stage.screenshot({ animations: "disabled" });

    const exported = PNG.sync.read(Buffer.from(frame.dataUrl.split(",")[1] ?? "", "base64"));
    const hosted = PNG.sync.read(playerPng);
    expect(hosted.width).toBe(exported.width);
    expect(hosted.height).toBe(exported.height);

    const diff = new PNG({ width: exported.width, height: exported.height });
    const diffPixels = pixelmatch(
      exported.data,
      hosted.data,
      diff.data,
      exported.width,
      exported.height,
      { threshold: 0.1, includeAA: false },
    );
    const ratio = diffPixels / (exported.width * exported.height);
    await test.info().attach("diff.png", { body: PNG.sync.write(diff), contentType: "image/png" });
    console.log(`[parity] diff=${String(diffPixels)} ratio=${(ratio * 100).toFixed(2)}%`);
    expect(ratio).toBeLessThanOrEqual(MAX_DIFF_RATIO);
  });
});
