/**
 * 导出音轨（`T46`）单测：排程、边界截断、失败语义、分块时间戳。
 *
 * 这里不碰浏览器 API：`OfflineAudioContext` / `AudioEncoder` / `AudioData` 全部用替身，
 * 断言的是"我们**要求** Web Audio 做什么"（`start/stop/setValueAtTime/linearRamp` 的参数）
 * 与"我们喂给编码器的字节是什么形状"（平面布局、长度、时间戳）。
 * 真正的混音结果只能靠真机听/靠 ffprobe 验，不在单测里假装。
 */
import { describe, expect, it } from "vitest";

import {
  AudioTrackUnavailableError,
  encodeTimeline,
  mixTimeline,
  renderAudioTrack,
} from "./audio-track.ts";
import type {
  AudioDataLike,
  AudioDataInitLike,
  AudioEncoderInitLike,
  AudioEncoderLike,
  EncodedAudioChunkLike,
  ExportAudioClip,
  OfflineAudioBufferLike,
  OfflineAudioContextLike,
} from "./audio-track.ts";

const SAMPLE_RATE = 48_000;

interface GainCall {
  readonly clipId: string;
  readonly method: "setValueAtTime" | "linearRampToValueAtTime";
  readonly value: number;
  readonly when: number;
}

interface SourceCall {
  readonly clipId: string;
  readonly method: "start" | "stop";
  readonly when: number;
  readonly offset?: number;
  readonly duration?: number;
}

function makeClip(over: Partial<ExportAudioClip> = {}): ExportAudioClip {
  return {
    clipId: "cue-1",
    src: "blob:audio-1",
    startMs: 0,
    durationMs: 1000,
    fadeInMs: 0,
    fadeOutMs: 0,
    gain: 1,
    ...over,
  };
}

/** 记录排程调用的假 OfflineAudioContext：decode 一律成功，渲染结果是一段可预测的斜坡 */
function createFakeContext(): {
  readonly context: OfflineAudioContextLike;
  readonly gains: GainCall[];
  readonly sources: SourceCall[];
} {
  const gains: GainCall[] = [];
  const sources: SourceCall[] = [];
  let currentClip = "unknown";
  const length = SAMPLE_RATE; // 1s
  const rendered: OfflineAudioBufferLike = {
    duration: 1,
    length,
    numberOfChannels: 1,
    sampleRate: SAMPLE_RATE,
    getChannelData: (channel: number) => {
      const data = new Float32Array(length);
      for (let i = 0; i < length; i += 1) data[i] = (i % 100) / 100 + channel;
      return data;
    },
  };
  const context: OfflineAudioContextLike = {
    sampleRate: SAMPLE_RATE,
    length,
    destination: {},
    createGain: () => ({
      gain: {
        value: 1,
        setValueAtTime: (value, when) => {
          gains.push({ clipId: currentClip, method: "setValueAtTime", value, when });
        },
        linearRampToValueAtTime: (value, when) => {
          gains.push({ clipId: currentClip, method: "linearRampToValueAtTime", value, when });
        },
      },
      connect: () => undefined,
      disconnect: () => undefined,
    }),
    createBufferSource: () => ({
      buffer: null,
      connect: () => undefined,
      disconnect: () => undefined,
      start: (when = 0, offset = 0, duration?: number) => {
        sources.push(
          duration === undefined
            ? { clipId: currentClip, method: "start", when, offset }
            : { clipId: currentClip, method: "start", when, offset, duration },
        );
      },
      stop: (when = 0) => {
        sources.push({ clipId: currentClip, method: "stop", when });
      },
    }),
    decodeAudioData: async () => rendered,
    startRendering: async () => rendered,
  };
  // clipId 只用于报错定位，排程断言按顺序取，不需要精确绑定
  return {
    context,
    gains,
    sources,
    setClip: (id: string) => {
      currentClip = id;
    },
  } as never;
}

const noBytes = async (): Promise<ArrayBuffer> => new ArrayBuffer(8);

describe("mixTimeline", () => {
  it("淡入淡出排到具体时刻，且 start/stop 用秒（不是毫秒）", async () => {
    const fake = createFakeContext() as unknown as {
      context: OfflineAudioContextLike;
      gains: GainCall[];
      sources: SourceCall[];
    };
    await mixTimeline([makeClip({ startMs: 200, durationMs: 1000, fadeInMs: 200, fadeOutMs: 400, gain: 0.5 })], 2000, {
      createContext: () => fake.context,
      fetchBytes: noBytes,
    });

    expect(fake.sources).toEqual([
      { clipId: "unknown", method: "start", when: 0.2, offset: 0, duration: 1 },
      { clipId: "unknown", method: "stop", when: 1.2 },
    ]);
    expect(fake.gains).toEqual([
      { clipId: "unknown", method: "setValueAtTime", value: 0, when: 0.2 },
      { clipId: "unknown", method: "linearRampToValueAtTime", value: 0.5, when: 0.4 },
      { clipId: "unknown", method: "setValueAtTime", value: 0.5, when: 0.8 },
      { clipId: "unknown", method: "linearRampToValueAtTime", value: 0, when: 1.2 },
    ]);
  });

  it("fadeIn+fadeOut 超过时长：先保淡入，淡出压到剩余长度", async () => {
    const fake = createFakeContext() as unknown as {
      context: OfflineAudioContextLike;
      gains: GainCall[];
    };
    await mixTimeline([makeClip({ startMs: 0, durationMs: 500, fadeInMs: 400, fadeOutMs: 400 })], 500, {
      createContext: () => fake.context,
      fetchBytes: noBytes,
    });
    // 淡入 0→0.4s，淡出只剩 0.1s：0.4s 起降到 0.5s
    expect(fake.gains.map((call) => [call.method, call.when])).toEqual([
      ["setValueAtTime", 0],
      ["linearRampToValueAtTime", 0.4],
      ["setValueAtTime", 0.4],
      ["linearRampToValueAtTime", 0.5],
    ]);
  });

  it("cue 超出总时长时截断到总时长", async () => {
    const fake = createFakeContext() as unknown as {
      context: OfflineAudioContextLike;
      sources: SourceCall[];
    };
    await mixTimeline([makeClip({ startMs: 800, durationMs: 5000 })], 1000, {
      createContext: () => fake.context,
      fetchBytes: noBytes,
    });
    expect(fake.sources).toEqual([
      { clipId: "unknown", method: "start", when: 0.8, offset: 0, duration: 0.2 },
      { clipId: "unknown", method: "stop", when: 1 },
    ]);
  });

  it("完全落在窗口外的 cue 不排程", async () => {
    const fake = createFakeContext() as unknown as {
      context: OfflineAudioContextLike;
      sources: SourceCall[];
      gains: GainCall[];
    };
    await mixTimeline([makeClip({ startMs: 1500, durationMs: 100 })], 1000, {
      createContext: () => fake.context,
      fetchBytes: noBytes,
    });
    expect(fake.sources).toEqual([]);
    expect(fake.gains).toEqual([]);
  });

  it("取字节失败 → AudioTrackUnavailableError，带 clipId", async () => {
    const fake = createFakeContext() as unknown as { context: OfflineAudioContextLike };
    await expect(
      mixTimeline([makeClip({ clipId: "cue-bad" })], 1000, {
        createContext: () => fake.context,
        fetchBytes: async () => {
          throw new Error("HTTP 404");
        },
      }),
    ).rejects.toThrowError(/音频素材取不到（cue-bad）：HTTP 404/u);
  });

  it("解码失败 → AudioTrackUnavailableError，带 clipId", async () => {
    const fake = createFakeContext() as unknown as { context: OfflineAudioContextLike };
    const broken: OfflineAudioContextLike = {
      ...fake.context,
      decodeAudioData: async () => {
        throw new Error("EncodingError");
      },
    };
    await expect(
      mixTimeline([makeClip({ clipId: "cue-decode" })], 1000, {
        createContext: () => broken,
        fetchBytes: noBytes,
      }),
    ).rejects.toThrowError(/音频素材解码失败（cue-decode）：EncodingError/u);
  });
});

interface EncodedCapture {
  readonly chunks: EncodedAudioChunkLike[];
  readonly data: AudioDataInitLike[];
}

function makeEncoder(capture: EncodedCapture, failAt?: number): (init: AudioEncoderInitLike) => AudioEncoderLike {
  return (init) => {
    let index = 0;
    const output = (chunk: EncodedAudioChunkLike): void => {
      capture.chunks.push(chunk);
      init.output(chunk);
    };
    return {
      encode(data: AudioDataLike) {
        const initData = data as unknown as AudioDataInitLike;
        capture.data.push(initData);
        // 真编码器是异步通过 output 交付的；这里同步交付，但**必须走 output**
        output({ timestamp: initData.timestamp });
        index += 1;
        if (failAt !== undefined && index === failAt) init.error(new Error("编码器崩了"));
      },
      flush: async () => undefined,
      close: () => undefined,
    };
  };
}

function makePcm(frames: number, channels: number): OfflineAudioBufferLike {
  return {
    duration: frames / SAMPLE_RATE,
    length: frames,
    numberOfChannels: channels,
    sampleRate: SAMPLE_RATE,
    getChannelData: (channel: number) => {
      const data = new Float32Array(frames);
      for (let i = 0; i < frames; i += 1) data[i] = channel * 1000 + i;
      return data;
    },
  };
}

describe("encodeTimeline", () => {
  const closeCalls: number[] = [];

  it("按 20ms 分块，时间戳由采样点算且单调，数据是平面布局", async () => {
    closeCalls.length = 0;
    const capture: EncodedCapture = { chunks: [], data: [] };
    const frames = SAMPLE_RATE / 5; // 200ms → 10 块 20ms
    const result = await encodeTimeline(makePcm(frames, 2), {
      createEncoder: makeEncoder(capture),
      createAudioData: (init) =>
        ({
          ...init,
          close: () => {
            closeCalls.push(init.timestamp);
          },
        }) as unknown as AudioDataLike,
    });

    expect(result.chunks).toHaveLength(10);
    expect(result.chunks[0]?.chunk.timestamp).toBe(0);
    expect(result.chunks.map((item) => item.chunk.timestamp)).toEqual(
      Array.from({ length: 10 }, (_, index) => Math.round((index * 960 * 1_000_000) / SAMPLE_RATE)),
    );
    // 平面布局：前 960 个是 ch0，紧接 960 个是 ch1
    const first = capture.data[0];
    expect(first?.data).toHaveLength(960 * 2);
    expect(first?.data[0]).toBe(0);
    expect(first?.data[959]).toBe(959);
    expect(first?.data[960]).toBe(1000);
    expect(first?.numberOfFrames).toBe(960);
    // AudioData 恰好 close 一次（每块一次）
    expect(closeCalls).toHaveLength(10);
  });

  it("codec:'aac' 时编码器收到 mp4a.40.2；不传则是 opus（T60 容器决定音频编码）", async () => {
    const seen: string[] = [];
    const capture: EncodedCapture = { chunks: [], data: [] };
    const base = makeEncoder(capture);
    const spy = (init: AudioEncoderInitLike): AudioEncoderLike => {
      seen.push(init.config.codec);
      return base(init);
    };
    await encodeTimeline(makePcm(960, 1), {
      createEncoder: spy,
      createAudioData: (init) => ({ ...init, close: () => undefined }) as unknown as AudioDataLike,
    });
    await encodeTimeline(makePcm(960, 1), {
      codec: "aac",
      createEncoder: spy,
      createAudioData: (init) => ({ ...init, close: () => undefined }) as unknown as AudioDataLike,
    });
    expect(seen).toEqual(["opus", "mp4a.40.2"]);
  });

  it("末尾不足一块时按实际帧数编", async () => {
    const capture: EncodedCapture = { chunks: [], data: [] };
    const frames = 1000; // 960 + 40
    const result = await encodeTimeline(makePcm(frames, 1), {
      createEncoder: makeEncoder(capture),
      createAudioData: (init) => ({ ...init, close: () => undefined }) as unknown as AudioDataLike,
    });
    expect(result.chunks).toHaveLength(2);
    expect(capture.data[1]?.numberOfFrames).toBe(40);
  });

  it("编码器报错 → AudioTrackUnavailableError", async () => {
    const capture: EncodedCapture = { chunks: [], data: [] };
    await expect(
      encodeTimeline(makePcm(2000, 1), {
        createEncoder: makeEncoder(capture, 2),
        createAudioData: (init) => ({ ...init, close: () => undefined }) as unknown as AudioDataLike,
      }),
    ).rejects.toThrowError(/音频编码失败：编码器崩了/u);
  });

  it("一块都没产出来 → AudioTrackUnavailableError（不假装有音轨）", async () => {
    await expect(
      encodeTimeline(makePcm(0, 1), {
        createEncoder: () => ({
          encode: () => undefined,
          flush: async () => undefined,
          close: () => undefined,
        }),
        createAudioData: (init) => ({ ...init, close: () => undefined }) as unknown as AudioDataLike,
      }),
    ).rejects.toThrowError(/没有产出任何数据块/u);
  });
});

describe("renderAudioTrack", () => {
  it("没有 cue 时直接明示，不产出一条空音轨", async () => {
    await expect(renderAudioTrack([], 1000)).rejects.toBeInstanceOf(AudioTrackUnavailableError);
    await expect(renderAudioTrack([], 1000)).rejects.toThrowError(/作品里没有音频/u);
  });
});
