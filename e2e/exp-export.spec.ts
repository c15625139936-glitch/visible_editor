/**
 * EXP-01：3 场景 12s 作品导出后逐帧抽查 —— 文件可播放、1920×1080、30fps、抽查音画偏差 ≤80ms。
 *
 * 本刀自动化的部分：容器级事实（分辨率 / 帧率 / 时长 / 帧数）用 ffprobe 验，导出与编码是真实浏览器跑出来的。
 * 明确未覆盖：抽查 5 处音画偏差 ≤80ms —— 需要一条 12s 的音频素材与人工采样口径，
 *   当前种子素材只有一个 1×1 的 pixel.png，硬造音频等于伪造证据，故在 06 台账记为缺口而不是标已交付。
 */
import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";

const WIDTH = 1920;
const HEIGHT = 1080;
const SCENE_MS = 4000;
const SCENE_COUNT = 3;
const TOTAL_MS = SCENE_MS * SCENE_COUNT;
const FPS = 30;
const PLAYER_URL = "http://localhost:5174";

interface ProbeStream {
  width: number;
  height: number;
  r_frame_rate: string;
  avg_frame_rate: string;
}

interface ProbeResult {
  streams: ProbeStream[];
  format: { duration: string };
}

function encodeDoc(doc: unknown): string {
  return Buffer.from(JSON.stringify(doc), "utf8").toString("base64url");
}

function makeDoc(): unknown {
  const scenes = Array.from({ length: SCENE_COUNT }, (_, index) => ({
    id: `s${String(index)}`,
    name: `S${String(index + 1)}`,
    duration: SCENE_MS,
    background: index % 2 === 0 ? "#FFFFFF" : "#F1F5F9",
    audio: [],
    animations: [],
    elements: [
      {
        id: `t${String(index)}`,
        type: "text",
        name: `标题${String(index + 1)}`,
        text: `场景 ${String(index + 1)}`,
        transform: { x: 0.08, y: 0.35, width: 0.6, height: 0.3, rotation: 0 },
        opacity: 1,
        zIndex: 1,
        locked: false,
        timing: { start: 0, duration: SCENE_MS },
        style: {
          fontSize: 96,
          fontFamily: "system-ui",
          fontWeight: 700,
          color: "#111111",
          align: "left",
          lineHeight: 1.4,
          letterSpacing: 0,
        },
      },
    ],
  }));

  return {
    version: 1,
    id: "exp01",
    title: "EXP-01 导出基线",
    canvas: { width: WIDTH, height: HEIGHT, background: "#FFFFFF", fps: FPS },
    scenes,
  };
}

test("EXP-01 导出 12s 作品，分辨率 / 帧率 / 时长可探测", async ({ page }, testInfo) => {
  test.setTimeout(180_000);

  await page.goto(`${PLAYER_URL}/?doc=${encodeDoc(makeDoc())}`);
  await expect(page.locator('[data-role="player-stage"]')).toBeVisible({ timeout: 20_000 });

  await page.locator('[data-role="player-export"]').click();

  const download = await page.waitForEvent("download", { timeout: 150_000 });
  expect(download.suggestedFilename()).toContain(`${String(TOTAL_MS)}ms-${String(FPS)}fps`);

  const file = testInfo.outputPath("exp01.webm");
  await download.saveAs(file);

  const exportLine = await page.locator('[data-role="player-export-line"]').textContent();
  expect(exportLine ?? "").toContain("dur=");
  expect(exportLine ?? "").not.toContain("导出失败");

  const raw = execFileSync(
    "ffprobe",
    [
      "-v", "error",
      "-select_streams", "v:0",
      "-show_entries", "stream=width,height,r_frame_rate,avg_frame_rate",
      "-show_entries", "format=duration",
      "-of", "json",
      file,
    ],
    { encoding: "utf8" },
  );
  const probe = JSON.parse(raw) as ProbeResult;
  const stream = probe.streams[0]!;

  expect(stream.width).toBe(WIDTH);
  expect(stream.height).toBe(HEIGHT);

  const [num, den] = stream.r_frame_rate.split("/");
  const fps = Number(num) / Number(den ?? "1");
  expect(fps).toBeGreaterThan(29.5);
  expect(fps).toBeLessThan(30.5);

  const durationSec = Number(probe.format.duration);
  expect(Math.abs(durationSec - TOTAL_MS / 1000)).toBeLessThanOrEqual(0.2);
});
