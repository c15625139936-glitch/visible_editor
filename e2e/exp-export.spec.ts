/**
 * EXP-01：3 场景 12s 作品导出后逐帧抽查 —— 文件可播放、1920×1080、30fps、**含音频**、
 * 抽查音画偏差 ≤80ms。
 *
 * 历史：`T39-c4` 之前这一条只验容器事实（分辨率 / 帧率 / 时长 / 帧数），文件头写着
 * "音画偏差需要一条 12s 音频素材与人工采样口径"，故成缺口。`T46` 给导出加了音轨之后
 * 缺口可以补掉，于是这一版把"含音频"做成真判据，三层，每层都断言数字：
 *
 * ① **容器层**（ffprobe streams）：有 `opus` 音频流；音频与视频 `start_time` 差 ≤80ms；
 *    容器 `duration` = 12.0s；视频 1920×1080 / ≈30fps。
 * ② **时间轴层**（ffprobe packets）：5 个探测点上取"最近视频帧 pts"与"最近音频包 pts"，
 *    两者差 ≤80ms；音频包整体覆盖 0 → 12s（防"音轨只盖了前半段"这种看不出来的残片）。
 * ③ **内容层**（ffmpeg 解码成 PCM、算 10ms 窗 RMS）：素材里 0ms / 2000ms 各一次 1kHz 脉冲，
 *    cue 从场景内 1000ms 起播 → 全片脉冲应落在 1.0 / 3.0 / 5.0 / 7.0 / 9.0 / 11.0s，
 *    断言每个能量起点与预期差 ≤80ms。
 *
 * 为什么非要第三层：前两层看的是容器自己报的时间戳，只要"看起来连续"就过；真出的错往往是
 * 排程把 cue 的 `start` 丢了、或跨场景累加错了，那样时间戳照样连续，只有**内容**会跑到
 * 0 / 4 / 8s 去。所以内容层才是音画同步的凭证，时间轴层守着"覆盖范围"。
 *
 * 素材用 `page.route()` 拦一条假 URL（`https://e2e-audio.invalid/exp01-burst.wav`）现造现喂：
 * 不依赖 Supabase 存储、不依赖外网，doc 里的 `src` 只是一个短 URL。
 *
 * **为什么不用 `data:` URL 内联**：第一版就是这么写的（4s WAV ≈64KB，base64 后 doc URL ≈114KB），
 * 结果播放页直接起不来 —— `player-stage` 20s 内 `element(s) not found`。原因是 **URL 长度**：
 * 整条 `?doc=` 是 request line 的一部分，Node 的 HTTP 服务端上限 16KB，超了直接回 `431`，
 * 页面根本没被渲染（VM 侧实测：`?doc=` 4KB → 200，20KB / 114KB → 431）。
 * 这条以后别再踩：**往 `?doc=` 里塞素材一定会在 16KB 处撞墙**，要喂二进制就走拦截或存储。
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

const WIDTH = 1920;
const HEIGHT = 1080;
const SCENE_MS = 4000;
const SCENE_COUNT = 3;
const TOTAL_MS = SCENE_MS * SCENE_COUNT;
const FPS = 30;
const SYNC_BUDGET_MS = 80;
import { PLAYER_URL } from "./env.ts";

/** 素材：8kHz 单声道就够 opus 编，用拦截喂进去，不占 URL 长度 */
const SRC_RATE = 8000;
/** doc 里只放这个短 URL；真正的字节由 `page.route()` 拦下来现给 */
const AUDIO_URL = "https://e2e-audio.invalid/exp01-burst.wav";
const SRC_MS = 4000;
/** 素材自己的时间轴上，脉冲在哪里响 */
const BURST_MS = [0, 2000];
const BURST_LEN_MS = 120;
/** cue 在场景内的起播时刻 → 脉冲落在 sceneStart + 1000 / + 3000 */
const CUE_START_MS = 1000;
const CUE_DURATION_MS = 3000;
/**
 * 时间轴层的 5 个探测点（毫秒）。两件事同时要满足：
 * ① 避开脉冲位置（1000/3000/…），让这一层只验时间戳骨架、不与内容层互相掩护；
 * ② **刻意落在两条栅格的公倍数之外**。音频包 20ms 一格、视频帧 33.333ms 一格，
 *    若探测点取 500/2500 这类值（500 = 25×20 = 15×33.333），最近邻两侧天然都落在格点上，
 *    差值恒等于 0 —— 那是"同余"，不是"同步"，量不出任何东西。取质数感的偏格点，
 *    "最近的音频包"与"最近的视频帧"必然各差一段，差值才反映真实抖动（预期十几毫秒）。
 */
const PROBE_MS = [617, 2533, 4517, 6521, 10507];
/** 内容层的期望脉冲时刻（毫秒） */
const EXPECTED_BURSTS_MS = Array.from({ length: SCENE_COUNT }, (_, index) => [
  index * SCENE_MS + CUE_START_MS + BURST_MS[0]!,
  index * SCENE_MS + CUE_START_MS + BURST_MS[1]!,
]).flat();

interface ProbeStream {
  index: number;
  codec_type: string;
  codec_name: string;
  start_time: string;
  width?: number;
  height?: number;
  r_frame_rate?: string;
  avg_frame_rate?: string;
}

interface ProbePacket {
  stream_index: number;
  pts_time: string;
}

interface ProbeResult {
  streams: ProbeStream[];
  packets: ProbePacket[];
  format: { duration: string };
}

function encodeDoc(doc: unknown): string {
  return Buffer.from(JSON.stringify(doc), "utf8").toString("base64url");
}

/**
 * 造一条"只在指定时刻响"的单声道 WAV：1kHz 正弦、两端 5ms 线性渐变。
 * 需要渐变是因为硬切会在频谱上摊一层宽带噪声，10ms 窗的 RMS 起点就被抹糊了，
 * 判据会从"±几毫秒"退化成"±半个脉冲"。
 */
function makeBurstWav(): Buffer {
  const total = Math.round((SRC_MS * SRC_RATE) / 1000);
  const bytes = new Uint8Array(44 + total * 2);
  const view = new DataView(bytes.buffer);
  const ascii = (offset: number, text: string): void => {
    for (let index = 0; index < text.length; index += 1) {
      view.setUint8(offset + index, text.charCodeAt(index));
    }
  };
  ascii(0, "RIFF");
  view.setUint32(4, 36 + total * 2, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // 单声道
  view.setUint32(24, SRC_RATE, true);
  view.setUint32(28, SRC_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, "data");
  view.setUint32(40, total * 2, true);

  const burstSamples = Math.round((BURST_LEN_MS * SRC_RATE) / 1000);
  const rampSamples = Math.max(1, Math.round(0.005 * SRC_RATE));
  for (const burstMs of BURST_MS) {
    const start = Math.round((burstMs * SRC_RATE) / 1000);
    for (let index = 0; index < burstSamples; index += 1) {
      const position = start + index;
      if (position >= total) break;
      const ramp = Math.min(1, index / rampSamples, (burstSamples - index) / rampSamples);
      const sample = Math.sin((2 * Math.PI * 1000 * index) / SRC_RATE) * 0.8 * ramp;
      view.setInt16(44 + position * 2, Math.round(sample * 32767), true);
    }
  }
  return Buffer.from(bytes);
}

function makeDoc(): unknown {
  const scenes = Array.from({ length: SCENE_COUNT }, (_, index) => ({
    id: `s${String(index)}`,
    name: `S${String(index + 1)}`,
    duration: SCENE_MS,
    background: index % 2 === 0 ? "#FFFFFF" : "#F1F5F9",
    audio: [
      {
        id: `a${String(index)}`,
        src: AUDIO_URL,
        start: CUE_START_MS,
        duration: CUE_DURATION_MS,
        volume: 1,
        fadeIn: 0,
        fadeOut: 0,
      },
    ],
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
    title: "EXP-01 导出基线（含音频）",
    canvas: { width: WIDTH, height: HEIGHT, background: "#FFFFFF", fps: FPS },
    scenes,
  };
}

/** 一次 ffprobe 拿全：流表 + 每包 pts。音画同步只用时间戳，不解码 */
function probe(file: string): ProbeResult {
  const raw = execFileSync(
    "ffprobe",
    [
      "-v", "error",
      "-show_entries", "stream=index,codec_type,codec_name,start_time,width,height,r_frame_rate,avg_frame_rate",
      "-show_entries", "packet=stream_index,pts_time",
      "-show_entries", "format=duration",
      "-of", "json",
      file,
    ],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  return JSON.parse(raw) as ProbeResult;
}

/** ffmpeg 解成 48kHz 单声道 f32，返回按 10ms 窗算好的 RMS 序列 */
function decodeWindows(file: string): number[] {
  const pcm = execFileSync(
    "ffmpeg",
    ["-v", "error", "-i", file, "-map", "0:a:0", "-ac", "1", "-ar", "48000", "-f", "f32le", "pipe:1"],
    { maxBuffer: 512 * 1024 * 1024 },
  );
  const samples = Math.floor(pcm.byteLength / 4);
  const view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  const windowSamples = 480; // 10ms @48k
  const windows: number[] = [];
  for (let start = 0; start + windowSamples <= samples; start += windowSamples) {
    let sum = 0;
    for (let index = 0; index < windowSamples; index += 1) {
      const value = view.getFloat32((start + index) * 4, true);
      sum += value * value;
    }
    windows.push(Math.sqrt(sum / windowSamples));
  }
  return windows;
}

/** 在 expectedMs ±200ms 里找能量起点：首个 RMS 超过峰值 20% 的 10ms 窗 */
function onsetMs(windows: readonly number[], expectedMs: number): number | null {
  const windowMs = 10;
  const from = Math.max(0, Math.floor((expectedMs - 200) / windowMs));
  const to = Math.min(windows.length - 1, Math.ceil((expectedMs + 200) / windowMs));
  let peak = 0;
  for (let index = from; index <= to; index += 1) {
    peak = Math.max(peak, windows[index] ?? 0);
  }
  if (peak <= 0) return null;
  for (let index = from; index <= to; index += 1) {
    if ((windows[index] ?? 0) > peak * 0.2) return index * windowMs;
  }
  return null;
}

/** 离 targetMs 最近的 pts（返回毫秒），空表返回 null */
function nearestPtsMs(values: readonly number[], targetMs: number): number | null {
  let best: number | null = null;
  let distance = Number.POSITIVE_INFINITY;
  for (const value of values) {
    const delta = Math.abs(value - targetMs);
    if (delta < distance) {
      distance = delta;
      best = value;
    }
  }
  return best;
}

test("EXP-01 导出 12s 含音频作品：分辨率 / 帧率 / 时长 + 音画偏差 ≤80ms", async ({ page }, testInfo) => {
  test.setTimeout(300_000);

  // 素材在导出时由页面 `fetch(src)` 取：拦下来现给字节，省掉存储与 CORS 依赖
  const wav = makeBurstWav();
  await page.route("**/exp01-burst.wav", (route) =>
    route.fulfill({
      status: 200,
      headers: {
        "content-type": "audio/wav",
        "access-control-allow-origin": "*",
        "cache-control": "no-store",
      },
      body: wav,
    }),
  );

  await page.goto(`${PLAYER_URL}/?doc=${encodeDoc(makeDoc())}`);

  // 先等「舞台」或「错误条」二者之一（`T39-c3` 的教训）：只等舞台会把"文档没解析成功"
  // 伪装成"慢"，20s 后只剩一句 element not found，真正的原因（431 / 校验失败）全被吞掉。
  const stage = page.locator('[data-role="player-stage"]');
  const errorBar = page.locator('[data-role="player-error"]');
  await expect
    .poll(async () => (await stage.count()) + (await errorBar.count()), { timeout: 20_000 })
    .toBeGreaterThan(0);
  const errorText = (await errorBar.count()) > 0 ? ((await errorBar.first().textContent()) ?? "") : "";
  expect(errorText, `播放页报错而不是渲染舞台：${errorText}`).toBe("");
  await expect(stage).toBeVisible({ timeout: 5_000 });

  await page.locator('[data-role="player-export"]').click();

  const download = await page.waitForEvent("download", { timeout: 240_000 });
  expect(download.suggestedFilename()).toContain(`${String(TOTAL_MS)}ms-${String(FPS)}fps`);

  const file = testInfo.outputPath("exp01-audio.webm");
  await download.saveAs(file);

  // 页面自己的结论先看：audio=on:N 才说明音轨编出来了并灌进容器（off 会带原因）
  const exportLine = (await page.locator('[data-role="player-export-line"]').textContent()) ?? "";
  expect(exportLine).toContain("dur=");
  expect(exportLine).not.toContain("导出失败");
  expect(exportLine).toMatch(/audio=on:\d+/);

  // `T60 = P-05`：容器必须照实报，且**与文件魔数对得上**——文本说 mp4、文件是 webm
  // 这种自相矛盾比只说错一次更坏，所以这里两头都读
  expect(exportLine).toMatch(/container=(?:mp4|webm)/u);
  const head = readFileSync(file).subarray(0, 12);
  const isMp4 = head.subarray(4, 8).toString("latin1") === "ftyp";
  const isWebm = head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3;
  expect(isMp4 !== isWebm, "产物既不是 MP4 也不是 WebM").toBe(true);
  expect(exportLine).toContain(isMp4 ? "container=mp4" : "container=webm");
  // 内嵌 Chromium 148 是开源构建，没有 H.264/AAC：这里必须走降级，且原因必须写出来。
  // 换句话说，这条同时守"降级路径真的被走了"，不是只守"文本里有 fallback 字样"
  expect(isWebm, "这份 Chromium 应该编不了 H.264").toBe(true);
  expect(exportLine).toContain("fallback=");
  expect(exportLine).toContain("WebM");
  const audioChunks = Number(/audio=on:(\d+)/.exec(exportLine)?.[1] ?? "0");
  // 12s / 20ms = 600 块；末块不足一个窗口时会少一两块，给一点余量
  expect(audioChunks).toBeGreaterThanOrEqual(595);
  expect(audioChunks).toBeLessThanOrEqual(602);

  const { streams, packets, format } = probe(file);
  const video = streams.find((stream) => stream.codec_type === "video");
  const audio = streams.find((stream) => stream.codec_type === "audio");
  expect(video, "导出产物里没有视频流").toBeDefined();
  expect(audio, "导出产物里没有音频流——音轨没进容器").toBeDefined();
  if (video === undefined || audio === undefined) return;

  // ① 容器层
  expect(audio.codec_name).toBe("opus");
  expect(Math.abs(Number(audio.start_time) - Number(video.start_time))).toBeLessThanOrEqual(
    SYNC_BUDGET_MS / 1000,
  );
  const durationSec = Number(format.duration);
  expect(Math.abs(durationSec - TOTAL_MS / 1000)).toBeLessThanOrEqual(0.05);

  expect(video.width).toBe(WIDTH);
  expect(video.height).toBe(HEIGHT);
  const [num, den] = (video.r_frame_rate ?? "0/1").split("/");
  const fps = Number(num) / Number(den ?? "1");
  expect(fps).toBeGreaterThan(29.5);
  expect(fps).toBeLessThan(30.5);

  // ② 时间轴层：五处探测点上，最近的音频包与视频帧不许差过一个预算
  const videoPtsMs = packets
    .filter((packet) => packet.stream_index === video.index)
    .map((packet) => Number(packet.pts_time) * 1000)
    .filter((value) => Number.isFinite(value))
    .sort((left, right) => left - right);
  const audioPtsMs = packets
    .filter((packet) => packet.stream_index === audio.index)
    .map((packet) => Number(packet.pts_time) * 1000)
    .filter((value) => Number.isFinite(value))
    .sort((left, right) => left - right);
  expect(videoPtsMs.length).toBeGreaterThanOrEqual(TOTAL_MS / 1000 * FPS - 2);
  expect(audioPtsMs.length).toBeGreaterThanOrEqual(590);

  const timelineReadings: string[] = [];
  for (const target of PROBE_MS) {
    const nearestAudio = nearestPtsMs(audioPtsMs, target);
    const nearestVideo = nearestPtsMs(videoPtsMs, target);
    expect(nearestAudio, `t=${String(target)}ms 附近没有音频包`).not.toBeNull();
    expect(nearestVideo, `t=${String(target)}ms 附近没有视频帧`).not.toBeNull();
    if (nearestAudio === null || nearestVideo === null) return;
    const delta = Math.abs(nearestAudio - nearestVideo);
    timelineReadings.push(`${String(target)}ms:音${nearestAudio.toFixed(0)}/视${nearestVideo.toFixed(0)}=${delta.toFixed(1)}ms`);
    expect(delta, `t=${String(target)}ms 处音画时间戳差 ${delta.toFixed(1)}ms`).toBeLessThanOrEqual(
      SYNC_BUDGET_MS,
    );
  }
  // 覆盖范围：首包在 0 附近、末包到 12s 附近（只盖前半段的音轨在这里就露馅）
  const firstAudio = audioPtsMs[0] ?? Number.NaN;
  const lastAudio = audioPtsMs[audioPtsMs.length - 1] ?? Number.NaN;
  expect(Math.abs(firstAudio)).toBeLessThanOrEqual(SYNC_BUDGET_MS);
  expect(lastAudio).toBeGreaterThanOrEqual(TOTAL_MS - SYNC_BUDGET_MS);

  // ③ 内容层：脉冲的实际位置（这一层才证明"该响的时候响的是该响的东西"）
  const windows = decodeWindows(file);
  const contentReadings: string[] = [];
  for (const expected of EXPECTED_BURSTS_MS) {
    const actual = onsetMs(windows, expected);
    expect(actual, `t=${String(expected)}ms 附近没有解出脉冲能量`).not.toBeNull();
    if (actual === null) return;
    const delta = actual - expected;
    contentReadings.push(`${String(expected)}ms→${String(actual)}ms(${delta >= 0 ? "+" : ""}${String(delta)}ms)`);
    expect(Math.abs(delta), `脉冲 ${String(expected)}ms 实际落在 ${String(actual)}ms`).toBeLessThanOrEqual(
      SYNC_BUDGET_MS,
    );
  }

  // 读数既 attach 也打到 stdout：attach 只在失败时留在 test-results 里，通过时目录会被清掉，
  // 于是"绿了但不知道具体多少"——判据里的数字得能被人看见，否则下一刀无从对比
  const readout = [
    `容器: ${format.duration}s / 视频 ${String(video.width)}×${String(video.height)} @${fps.toFixed(2)}fps / 音频 ${audio.codec_name} start=${audio.start_time}`,
    `音频块: ${String(audioChunks)}（20ms/块）`,
    `时间轴: ${timelineReadings.join(" | ")}`,
    `内容: ${contentReadings.join(" | ")}`,
  ].join("\n");
  console.log(`\n[EXP-01 读数]\n${readout}`);
  await testInfo.attach("exp01-readout.txt", { body: readout, contentType: "text/plain" });
});
