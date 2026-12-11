import { describe, expect, it } from "vitest";
import { createMixer } from "./audio";
import type { AudioClipSpec, AudioGraphLike, GainLike, SourceLike } from "./audio";

class Gain implements GainLike {
  readonly calls: number[] = [];
  setGain(v: number): void { this.calls.push(v); }
  rampTo(v: number, atMs: number): void { void atMs; this.calls.push(v); }
  disconnect(): void {}
}

class Source implements SourceLike {
  startedAt = Number.NaN;
  start(when: number, offset: number, duration: number): void { void offset; void duration; this.startedAt = when; }
  stop(atMs: number): void { void atMs; }
  disconnect(): void {}
  onended(fn: () => void): () => void { this.ended = fn; return () => { this.ended = null; }; }
  ended: (() => void) | null = null;
}

function makeGraph(): AudioGraphLike {
  return {
    currentTimeMs: 0,
    state: "running",
    resume: () => undefined,
    suspend: () => undefined,
    createGain: (gain: number): GainLike => { void gain; return new Gain(); },
    createSource: (bufferId: string, dest: GainLike): SourceLike => { void bufferId; void dest; return new Source(); },
    loadBuffer: async (assetId: string, src: string): Promise<string> => { void src; return "b:" + assetId; },
  };
}

const clip: AudioClipSpec = {
  clipId: "c1", assetId: "a1", src: "http://localhost:5174/demo-audio.wav",
  startMs: 0, durationMs: 3000, fadeInMs: 0, fadeOutMs: 0, gain: 1,
};

describe("audioReading 的基准", () => {
  it("换算到时间轴，而不是吐声卡绝对时间", async () => {
    let audioNow = 5000;
    const mixer = createMixer({ audioNowMs: () => audioNow, createGraph: () => makeGraph() });
    await mixer.load([clip]);
    expect(mixer.audioReading()).toBeNull();
    mixer.apply(1000, [clip], { playing: true });
    expect(mixer.audioReading()?.seconds).toBeCloseTo(1, 3);
    audioNow = 5750;
    expect(mixer.audioReading()?.seconds).toBeCloseTo(1.75, 3);
    expect(mixer.audioReading()?.seconds).not.toBeCloseTo(5.75, 1);
  });

  it("seek 之后到下一次 apply 之间没有可信读数", async () => {
    let audioNow = 5000;
    const mixer = createMixer({ audioNowMs: () => audioNow, createGraph: () => makeGraph() });
    await mixer.load([clip]);
    mixer.apply(1000, [clip], { playing: true });
    mixer.seek(4000);
    expect(mixer.audioReading()).toBeNull();
    audioNow = 5200;
    mixer.apply(4000, [clip], { playing: true });
    expect(mixer.audioReading()?.seconds).toBeCloseTo(4, 3);
    audioNow = 5400;
    expect(mixer.audioReading()?.seconds).toBeCloseTo(4.2, 3);
  });

  it("pause 期间返回 null，resume 后仍要等一次 apply", async () => {
    const mixer = createMixer({ audioNowMs: () => 5000, createGraph: () => makeGraph() });
    await mixer.load([clip]);
    mixer.apply(1000, [clip], { playing: true });
    mixer.pause();
    expect(mixer.audioReading()).toBeNull();
    mixer.resume(1000);
    expect(mixer.audioReading()).toBeNull();
  });

  it("realign 让读数失效并计一次 resyncs", async () => {
    const mixer = createMixer({ audioNowMs: () => 5000, createGraph: () => makeGraph() });
    await mixer.load([clip]);
    mixer.apply(1000, [clip], { playing: true });
    mixer.realign();
    expect(mixer.counters().resyncs).toBe(1);
    expect(mixer.audioReading()).toBeNull();
  });
});
