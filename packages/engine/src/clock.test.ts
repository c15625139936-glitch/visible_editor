/**
 * clock 的查询式行为契约用例（T10 / CHG-028 §6）。
 *
 * 全部用注入的假源：`monotonic` 是可控累加器，`audio` 是可控读数（可返回 null）。
 * 不碰真实时间，所以 60 秒漂移能在毫秒级跑完。
 */
import { describe, expect, it } from "vitest";
import { createClock, type ClockSources } from "./clock";

/** 纯单调源夹具（无 audio）：E9 / E2 相关用例用 */
function makeMono(initial = 0): { sources: ClockSources; advance: (delta: number) => void } {
  let mono = initial;
  return {
    sources: { monotonic: () => mono },
    advance: (delta: number) => {
      mono += delta;
    },
  };
}

/** 单调 + 音频双源夹具：audio 可空（null = 无可信读数） */
function makeDual(initialMono: number, initialAudioMs: number | null): {
  sources: ClockSources;
  stepMono: (delta: number) => void;
  stepAudio: (delta: number) => void;
} {
  let mono = initialMono;
  let audioMs = initialAudioMs;
  return {
    sources: {
      monotonic: () => mono,
      audio: () => (audioMs === null ? null : { seconds: audioMs / 1000 }),
    },
    stepMono: (delta: number) => {
      mono += delta;
    },
    stepAudio: (delta: number) => {
      if (audioMs !== null) audioMs += delta;
    },
  };
}

describe("createClock", () => {
  it("用例 1（E1）：初始 now() 为 0，未播放不调用源", () => {
    let called = 0;
    const clock = createClock({
      monotonic: () => {
        called += 1;
        return 999999;
      },
    });
    expect(clock.now()).toBe(0);
    expect(called).toBe(0);
    expect(clock.isPlaying()).toBe(false);
  });

  it("用例 2（E2）：play 后推进 1 个源秒 → now() = 1000", () => {
    const m = makeMono(0);
    const clock = createClock(m.sources);
    clock.play();
    m.advance(1000);
    expect(clock.now()).toBe(1000);
  });

  it("用例 3（E4）：pause 后源再推进 500ms → now() 不变", () => {
    const m = makeMono(0);
    const clock = createClock(m.sources);
    clock.play();
    m.advance(500);
    expect(clock.now()).toBe(500);
    clock.pause();
    m.advance(500);
    expect(clock.now()).toBe(500);
  });

  it("用例 4（E5）：pause 冻结 3000ms 源时间后 play → 从冻结值续，不叠加那 3000ms", () => {
    const m = makeMono(0);
    const clock = createClock(m.sources);
    clock.play();
    m.advance(1000); // now = 1000
    clock.pause();
    m.advance(3000); // 暂停期间源跑了 3000，不该算进时间轴
    clock.play();
    expect(clock.now()).toBe(1000); // 续播点回到冻结值
    m.advance(500);
    expect(clock.now()).toBe(1500); // 只按续播后的推进计
  });

  it("用例 5（E7）：播放中 seek(5000) → 立刻 5000", () => {
    const m = makeMono(0);
    const clock = createClock(m.sources);
    clock.play();
    m.advance(800);
    expect(clock.now()).toBe(800);
    clock.seek(5000);
    expect(clock.now()).toBe(5000);
  });

  it("用例 6（E6）：setRate(0.5) 推进 2 源秒得 1000；再 setRate(2) 切换点前后差 ≤ 1ms", () => {
    const m = makeMono(0);
    const clock = createClock(m.sources);
    clock.play();
    clock.setRate(0.5);
    expect(clock.rate()).toBe(0.5);
    m.advance(2000); // 半速：2 源秒 = 1 千毫秒
    expect(clock.now()).toBe(1000);
    const beforeSwitch = clock.now();
    clock.setRate(2);
    const afterSwitch = clock.now();
    expect(Math.abs(afterSwitch - beforeSwitch)).toBeLessThanOrEqual(1);
    m.advance(1000); // 倍速续推
    expect(clock.now()).toBe(3000);
  });

  it("用例 7（E3 / D1）：60 秒单调漂移 +0.3%，音频准确 → 全程 |now − audio| ≤ 10ms", () => {
    // 上界 = 容差：D6 裁定把默认容差压到 5，所以这里不传参，直接用默认值断言 ≤10ms。
    // “默认必须 <10”是代码层面的约束（见 clock.ts 约定 4），本用例仅验证默认行为。
    const STEP_MS = 60;
    const d = makeDual(0, 0);
    const clock = createClock(d.sources); // 默认容差 5（D6）
    clock.play();
    let maxDev = 0;
    let audioMs = 0;
    for (let i = 0; i < 1000; i += 1) {
      // 单调晶振比音频快 0.3%：同样的墙钟，音频准确、单调多跑 0.3%
      audioMs += STEP_MS;
      d.stepAudio(STEP_MS);
      d.stepMono(STEP_MS * 1.003);
      const dev = Math.abs(clock.now() - audioMs);
      if (dev > maxDev) maxDev = dev;
    }
    expect(maxDev).toBeLessThanOrEqual(10);
    expect(Math.abs(clock.now() - audioMs)).toBeLessThanOrEqual(10);
  });

  it("用例 8（约定 4）：音频在 ±3ms 抖动（默认容差 5 内）→ 不重锚，now 仍走单调投影", () => {
    const d = makeDual(0, 0);
    const clock = createClock(d.sources); // driftToleranceMs 默认 5（D6）
    clock.play();
    d.stepMono(1000);
    d.stepAudio(997); // audio = 997，投影 = 1000，|997 − 1000| = 3 ≤ 5 → 不校
    expect(clock.now()).toBe(1000); // 跟随单调投影，未被拽向音频
    d.stepMono(1000);
    d.stepAudio(1000); // audio = 1997，投影 = 2000，偏 3 ≤ 5 → 仍不校
    expect(clock.now()).toBe(2000);
  });

  it("用例 9（E8）：防御性契约——真实 performance.now() 单调，此处验证非单调输入仍被 E8 钳住", () => {
    // 防御性契约：真实 performance.now() 单调，此处验证非单调输入仍被 E8 钳住。
    let mono = 0;
    const glitchy: ClockSources = { monotonic: () => mono };
    const clock = createClock(glitchy);
    clock.play();
    let prev = -Infinity;
    const samples = [10, 40, 15, 90, 120, 100, 260]; // 含两处回跳（15<40、100<120）
    for (const value of samples) {
      mono = value;
      const n = clock.now();
      expect(Number.isInteger(n)).toBe(true);
      expect(n).toBeGreaterThanOrEqual(prev);
      prev = n;
    }
  });

  it("用例 10（约定 2）：audio() 返回 null 时不校锚，退回单调推进", () => {
    const d = makeDual(0, null);
    const clock = createClock(d.sources);
    clock.play();
    d.stepMono(1000);
    expect(clock.now()).toBe(1000); // 无音频读数 → 纯单调，不受影响
  });

  it("用例 11（E4 / 幂等）：重复 play 不重锚、pause 未播放时为 no-op", () => {
    const m = makeMono(0);
    const clock = createClock(m.sources);
    clock.pause(); // 未播放 → 应 no-op，不改变位置
    expect(clock.now()).toBe(0);
    clock.play();
    m.advance(700);
    clock.play(); // 已在播放 → 不重锚，位置不回退
    expect(clock.now()).toBe(700);
    expect(clock.isPlaying()).toBe(true);
  });

  it("用例 12（D6 已知降级）：显式容差 50 + 粗粒度音频源 → 锯齿峰 ≤ 50ms", () => {
    // 这是对 50–250ms 粒度源的已知降级：真实项目中
    // HTMLMediaElement.currentTime 就是这种粗粒度读数（~250ms），它无法支撑
    // ±10ms 的精确同步承诺。豁免 10ms，不是缺陷。
    // “上界 = 容差”：本用例验证“宿主显式选 50 时，行为确实与默认 5 不同”，
    // 所以断言同时验证 maxDev > 10（默认与显式不同）与 maxDev ≤ 50（上界=容差）。
    const STEP_MS = 200;
    const FRAME_MS = 16;
    const d = makeDual(0, 0);
    const clock = createClock(d.sources, { driftToleranceMs: 50 });
    clock.play();
    let maxDev = 0;
    let audioMs = 0;
    let monoMs = 0;
    for (let i = 0; i < 60000 / FRAME_MS; i += 1) {
      monoMs += FRAME_MS * 1.003; // 单调每帧多跑 0.3%
      d.stepMono(FRAME_MS * 1.003);
      if (monoMs - audioMs >= STEP_MS) {
        // 粗粒度音频：每 200ms 才刷新一次读数
        audioMs += STEP_MS;
        d.stepAudio(STEP_MS);
      }
      const dev = Math.abs(clock.now() - audioMs);
      if (dev > maxDev) maxDev = dev;
    }
    expect(maxDev).toBeGreaterThan(10); // 与默认容差 5 行为不同（证明显式传参有作用）
    expect(maxDev).toBeLessThanOrEqual(50); // 上界 = 容差
  });
});
