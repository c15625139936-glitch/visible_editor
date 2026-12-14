/**
 * CAN-08：元素拖到画布外 —— 播放与导出按画布边界裁切、不留黑边、不溢出。
 *
 * 与 frame-parity 同一套机制：同一个 doc、同一个 t，harness 出 PNG、播放页截图，
 * 逐像素比。差别只在于文档里有一个越界元素（x=0.9、宽 0.4 → 右边界 1.3），
 * 因此这条用例同时证明"越界部分被同样地裁掉"，而不是一边溢出、一边裁切。
 *
 * 不比较编辑器画布：编辑态按 CAN-08 要求**可见画布外元素**，与播放/导出的口径本就不同，
 * 拿它做像素比对等于自欺。
 */
import { expect, test } from "@playwright/test";
import { PNG } from "pngjs";
import pixelmatch from "pixelmatch";

const HARNESS_URL = "http://localhost:5175/fixtures/frame-harness.html";
const PLAYER_URL = "http://localhost:5174";
const WIDTH = 640;
const HEIGHT = 360;
const TARGET_T = 0;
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
    id: "can08-clip",
    title: "CAN-08 越界裁切",
    canvas: { width: WIDTH, height: HEIGHT, background: "#FFFFFF", fps: 30 },
    scenes: [
      {
        id: "s1",
        name: "S1",
        duration: 500,
        background: "#FFFFFF",
        elements: [
          {
            id: "in",
            type: "text",
            name: "内",
            text: "画布内",
            transform: { x: 0.05, y: 0.3, width: 0.3, height: 0.2, rotation: 0 },
            opacity: 1,
            zIndex: 1,
            locked: false,
            timing: { start: 0, duration: 500 },
            style: {
              fontSize: 32,
              fontFamily: "system-ui",
              fontWeight: 400,
              color: "#111111",
              align: "left",
              lineHeight: 1.4,
              letterSpacing: 0,
            },
          },
          {
            id: "out",
            type: "text",
            name: "越界",
            text: "越界文字",
            transform: { x: 0.9, y: 0.5, width: 0.4, height: 0.2, rotation: 0 },
            opacity: 1,
            zIndex: 2,
            locked: false,
            timing: { start: 0, duration: 500 },
            style: {
              fontSize: 32,
              fontFamily: "system-ui",
              fontWeight: 400,
              color: "#2F6FEB",
              align: "left",
              lineHeight: 1.4,
              letterSpacing: 0,
            },
          },
        ],
        audio: [],
        animations: [],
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

test.describe("CAN-08 越界元素裁切一致", () => {
  test("越界元素在播放页与导出帧上被同样裁切", async ({ page }) => {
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
    console.log(`[can08] diff=${String(diffPixels)} ratio=${(ratio * 100).toFixed(2)}%`);
    expect(ratio).toBeLessThanOrEqual(MAX_DIFF_RATIO);

    let edgePainted = 0;
    for (let y = 0; y < exported.height; y += 1) {
      const index = (exported.width * y + exported.width - 1) * 4;
      const r = exported.data[index] ?? 0;
      const g = exported.data[index + 1] ?? 0;
      const b = exported.data[index + 2] ?? 0;
      if (r !== 255 || g !== 255 || b !== 255) edgePainted += 1;
    }
    expect(edgePainted).toBeGreaterThan(0);

    const scroll = await page.locator('[data-role="player-stage"]').evaluate((element) => ({
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
      scrollHeight: element.scrollHeight,
      clientHeight: element.clientHeight,
    }));
    expect(scroll.scrollWidth).toBeLessThanOrEqual(scroll.clientWidth + 1);
    expect(scroll.scrollHeight).toBeLessThanOrEqual(scroll.clientHeight + 1);
  });
});
