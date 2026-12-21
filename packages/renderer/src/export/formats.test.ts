/**
 * 容器决策（`T60 = P-05`）单测：纯函数 + 探测注入，不碰任何浏览器 API。
 *
 * 三条分支各一条用例，且都断言**容器 + 原因文本**两件事：
 * 只断言容器会让"为什么不是 MP4"这句话失守——而那句话是要给用户看的。
 */
import { describe, expect, it } from "vitest";
import {
  AAC_CODEC,
  H264_CODEC_CANDIDATES,
  chooseContainer,
  probeExportFormat,
} from "./formats";
import type { ConfigSupportProbe } from "./formats";

const INPUT = {
  width: 1920,
  height: 1080,
  framerate: 30,
  bitrate: 8_000_000,
  sampleRate: 48_000,
  numberOfChannels: 2,
};

function probeOf(answer: (config: Record<string, unknown>) => boolean): ConfigSupportProbe & {
  readonly seen: Record<string, unknown>[];
} {
  const seen: Record<string, unknown>[] = [];
  return {
    seen,
    isConfigSupported(config) {
      seen.push(config);
      return Promise.resolve({ supported: answer(config) });
    },
  };
}

describe("chooseContainer", () => {
  it("H.264 与 AAC 都支持 → MP4，编码串就是探测命中的那个", () => {
    expect(chooseContainer({ codec: "avc1.4D401F", aac: true })).toEqual({
      container: "mp4",
      codec: "avc1.4D401F",
      reason: null,
    });
  });

  it("编不了 H.264 → WebM，且原因里点名 avc1 与降级结果", () => {
    const choice = chooseContainer({ codec: null, aac: true });
    expect(choice.container).toBe("webm");
    expect(choice.codec).toBeNull();
    expect(choice.reason).toContain("avc1");
    expect(choice.reason).toContain("WebM");
  });

  it("H.264 有但 AAC 没有 → 仍是 WebM（不出无音轨 MP4），原因点名 AAC", () => {
    const choice = chooseContainer({ codec: "avc1.42E01E", aac: false });
    expect(choice.container).toBe("webm");
    expect(choice.reason).toContain(AAC_CODEC);
    expect(choice.reason).toContain("WebM");
  });

  it("强指 webm 不走探测结论；强指 mp4 不做支持性否决（探测没给编码串就用候选表第一个）", () => {
    expect(chooseContainer({ codec: "avc1.42E01E", aac: true }, "webm").container).toBe("webm");
    const forced = chooseContainer({ codec: null, aac: false }, "mp4");
    expect(forced.container).toBe("mp4");
    expect(forced.codec).toBe(H264_CODEC_CANDIDATES[0]);
  });
});

describe("probeExportFormat", () => {
  it("探测请求必须带 avc:{format:'avc'}——annexb 会放出 MP4 装不下的裸流", async () => {
    const video = probeOf(() => true);
    await probeExportFormat(INPUT, { videoEncoder: video, audioEncoder: probeOf(() => true) });
    expect(video.seen).toHaveLength(1);
    expect(video.seen[0]).toMatchObject({
      codec: H264_CODEC_CANDIDATES[0],
      width: 1920,
      height: 1080,
      framerate: 30,
      avc: { format: "avc" },
    });
  });

  it("候选表逐个试：前两个不支持时命中第三个，且不白试第四个", async () => {
    const video = probeOf((config) => config.codec === H264_CODEC_CANDIDATES[2]);
    const support = await probeExportFormat(INPUT, {
      videoEncoder: video,
      audioEncoder: probeOf(() => true),
    });
    expect(support.codec).toBe(H264_CODEC_CANDIDATES[2]);
    expect(video.seen).toHaveLength(3);
  });

  it("isConfigSupported 抛错当作不支持，不把探测变成致命错误", async () => {
    const support = await probeExportFormat(INPUT, {
      videoEncoder: {
        isConfigSupported() {
          return Promise.reject(new Error("boom"));
        },
      },
      audioEncoder: probeOf(() => false),
    });
    expect(support).toEqual({ codec: null, aac: false });
  });

  it("宿主没给 VideoEncoder / AudioEncoder（node、旧 Safari）= 两个都不支持", async () => {
    const support = await probeExportFormat(INPUT, {});
    expect(support).toEqual({ codec: null, aac: false });
  });

  it("AAC 探测参数是 mp4a.40.2 + 48k/双声道", async () => {
    const audio = probeOf(() => true);
    await probeExportFormat(INPUT, { videoEncoder: probeOf(() => false), audioEncoder: audio });
    expect(audio.seen[0]).toMatchObject({
      codec: AAC_CODEC,
      sampleRate: 48_000,
      numberOfChannels: 2,
    });
  });
});
