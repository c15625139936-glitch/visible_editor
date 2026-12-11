import { describe, expect, it } from "vitest";
import { createClock } from "./clock";

describe("硬对齐通知", () => {
  it("偏差大于容差时对齐并通知一次", () => {
    let mono = 0;
    let audioSec = 0;
    let aligns = 0;
    const clock = createClock(
      { monotonic: () => mono, audio: () => ({ seconds: audioSec }) },
      { onAudioAlign: () => { aligns += 1; } },
    );
    clock.seek(0);
    clock.play();
    mono = 100;
    audioSec = 0.5;
    expect(clock.now()).toBe(500);
    expect(aligns).toBe(1);
    mono = 200;
    audioSec = 0.6;
    expect(clock.now()).toBe(600);
    expect(aligns).toBe(1);
  });

  it("不传回调不抛", () => {
    let mono = 0;
    const clock = createClock({ monotonic: () => mono, audio: () => ({ seconds: 0.5 }) });
    clock.seek(0);
    clock.play();
    mono = 100;
    expect(() => clock.now()).not.toThrow();
  });
});
