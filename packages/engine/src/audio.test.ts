/**
 * Mixer 单测（T22 · B2′–B11）。
 *
 * fake 图把"声卡走到哪、图是什么状态、源何时自然结束"全交给用例摆布：
 * - 声卡读数由 `setAudioNow` 逐次摆布，apply 内部读几次由 spy 计数锁住；
 * - `onended` 不自动派发，用例点 `fireEnded()` 才清理。
 *
 * 断言一律用字面量（40 号规则：期望值不取实现里的常量）。
 */
import { describe, expect, it } from "vitest";
import {
  createMixer,
  MixerDestroyedError,
  type AudioClipSpec,
  type AudioGraphLike,
  type GainLike,
  type MixerLimits,
  type SourceLike,
} from "./audio";

interface GainEvent {
  readonly kind: "set" | "ramp";
  readonly value: number;
  readonly atMs: number;
}

class FakeGain implements GainLike {
  readonly events: GainEvent[] = [];
  disconnectCalls = 0;

  constructor(
    private readonly clock: () => number,
    readonly initialGain: number,
  ) {}

  setGain(v: number): void {
    this.events.push({ kind: "set", value: v, atMs: this.clock() });
  }

  rampTo(v: number, atMs: number): void {
    this.events.push({ kind: "ramp", value: v, atMs });
  }

  disconnect(): void {
    this.disconnectCalls += 1;
  }

  get ramps(): readonly GainEvent[] {
    return this.events.filter((e) => e.kind === "ramp");
  }

  get setCalls(): number {
    return this.events.filter((e) => e.kind === "set").length;
  }
}

class FakeSource implements SourceLike {
  readonly starts: Array<{ whenMs: number; offsetMs: number; durationMs: number }> = [];
  readonly stops: number[] = [];
  disconnectCalls = 0;
  private readonly ended = new Set<() => void>();

  constructor(
    readonly bufferId: string,
    readonly dest: GainLike,
  ) {}

  start(whenMs: number, offsetMs: number, durationMs: number): void {
    this.starts.push({ whenMs, offsetMs, durationMs });
  }

  stop(atMs: number): void {
    this.stops.push(atMs);
  }

  disconnect(): void {
    this.disconnectCalls += 1;
  }

  onended(fn: () => void): () => void {
    this.ended.add(fn);
    return () => {
      this.ended.delete(fn);
    };
  }

  fireEnded(): void {
    for (const fn of [...this.ended]) fn();
  }
}

class FakeGraph implements AudioGraphLike {
  currentTimeMs = 0;
  state: "running" | "suspended" | "closed" = "running";
  readonly gains: FakeGain[] = [];
  readonly sources: FakeSource[] = [];
  readonly loads: Array<{ assetId: string; src: string }> = [];
  resumeCalls = 0;
  suspendCalls = 0;
  loadError: Error | null = null;

  constructor(private readonly clock: () => number) {}

  resume(): void {
    this.resumeCalls += 1;
    this.state = "running";
  }

  // suspend 只记次数、**不改 state**：真实宿主的 suspend 是异步的，暂停后上下文仍可能
  // 报 running——这样 B11 的"暂停 → null"测的才是混音器自己的 paused 闸门，
  // 而不是被图的 state 顺手挡掉（M6 的受体必须是它）。
  suspend(): void {
    this.suspendCalls += 1;
  }

  createGain(gain: number): GainLike {
    const g = new FakeGain(this.clock, gain);
    this.gains.push(g);
    return g;
  }

  createSource(bufferId: string, dest: GainLike): SourceLike {
    const s = new FakeSource(bufferId, dest);
    this.sources.push(s);
    return s;
  }

  loadBuffer(assetId: string, src: string): Promise<string> {
    this.loads.push({ assetId, src });
    if (this.loadError !== null) return Promise.reject(this.loadError);
    return Promise.resolve(`buf:${assetId}`);
  }
}

function harness(limits?: MixerLimits) {
  let audioNowMs = 0;
  let audioReads = 0;
  const graph = new FakeGraph(() => audioNowMs);
  const mixer = createMixer(
    {
      audioNowMs: () => {
        audioReads += 1;
        return audioNowMs;
      },
      createGraph: () => graph,
    },
    limits,
  );
  return {
    mixer,
    graph,
    setAudioNow(v: number): void {
      audioNowMs = v;
    },
    get audioReads(): number {
      return audioReads;
    },
  };
}

function clip(over: Partial<AudioClipSpec> = {}): AudioClipSpec {
  return {
    clipId: "c1",
    assetId: "a1",
    src: "https://cdn.test/a.mp3",
    startMs: 0,
    durationMs: 1000,
    fadeInMs: 0,
    fadeOutMs: 0,
    gain: 0.5,
    ...over,
  };
}

/** B8′：hold 锚点 → 衰减到 0 → 衰减终点停源；三段关系精确。 */
function expectSoftStop(gain: FakeGain | undefined, source: FakeSource | undefined): void {
  const ramps = gain?.ramps ?? [];
  const hold = ramps[ramps.length - 2];
  const ramp = ramps[ramps.length - 1];
  const holdAt = hold?.atMs ?? 0;
  const rampAt = ramp?.atMs ?? 0;
  const stopAt = source?.stops[0] ?? 0;
  expect(hold?.value).toBe(0.5);
  expect(ramp?.value).toBe(0);
  expect(holdAt < rampAt).toBe(true);
  expect(rampAt - holdAt).toBe(30);
  expect(stopAt - rampAt).toBe(0);
}

describe("B2 相对偏移不累积（声卡快 1%）", () => {
  it("t 每步 +500、声卡每步 +505：起点、相位、时长恒在 ±3ms 内", async () => {
    const h = harness({ lookaheadMs: 300 });
    const clips = [
      clip({ clipId: "c1", startMs: 0 }),
      clip({ clipId: "c2", startMs: 500 }),
      clip({ clipId: "c3", startMs: 1000 }),
    ];
    await h.mixer.load(clips);

    h.setAudioNow(100);
    h.mixer.apply(0, clips, { playing: true });
    h.setAudioNow(605);
    h.mixer.apply(500, clips, { playing: true });
    h.setAudioNow(1110);
    h.mixer.apply(1000, clips, { playing: true });

    expect(h.graph.sources).toHaveLength(3);
    const s0 = h.graph.sources[0]?.starts[0];
    const s1 = h.graph.sources[1]?.starts[0];
    const s2 = h.graph.sources[2]?.starts[0];
    // 排程起点：恒等于 audioNowMs + (clip.startMs - tMs)。
    expect(Math.abs((s0?.whenMs ?? 0) - 100)).toBeLessThanOrEqual(3);
    expect(Math.abs((s1?.whenMs ?? 0) - 605)).toBeLessThanOrEqual(3);
    expect(Math.abs((s2?.whenMs ?? 0) - 1110)).toBeLessThanOrEqual(3);
    // 相位不被漂移吃掉：迟到的 clip 才会 offset > 0，这里三个都不该迟到。
    // 只断 whenMs 抓不到固定锚点——迟到 clamp 会把起点重新吸到 spanStart 上，
    // 累积的偏移只会体现在 offset 与 duration 里（M4′ 的唯一受体）。
    expect(s0?.offsetMs).toBeLessThanOrEqual(3);
    expect(s1?.offsetMs).toBeLessThanOrEqual(3);
    expect(s2?.offsetMs).toBeLessThanOrEqual(3);
    expect(Math.abs((s0?.durationMs ?? 0) - 1000)).toBeLessThanOrEqual(3);
    expect(Math.abs((s1?.durationMs ?? 0) - 1000)).toBeLessThanOrEqual(3);
    expect(Math.abs((s2?.durationMs ?? 0) - 1000)).toBeLessThanOrEqual(3);
  });

  it("3 次 apply × 2 个 clip：deps.audioNowMs 只被调用 3 次", async () => {
    const h = harness({ lookaheadMs: 300 });
    const clips = [clip({ clipId: "c1", startMs: 0 }), clip({ clipId: "c2", startMs: 100 })];
    await h.mixer.load(clips);

    h.setAudioNow(100);
    h.mixer.apply(0, clips, { playing: true });
    h.setAudioNow(200);
    h.mixer.apply(100, clips, { playing: true });
    h.setAudioNow(300);
    h.mixer.apply(200, clips, { playing: true });

    expect(h.audioReads).toBe(3);
  });
});

describe("B3 每个 clip 只 start 一次", () => {
  it("同一 clip 被 apply 看见 20 次 → 只建 1 个源、只 start 1 次", async () => {
    const h = harness({ lookaheadMs: 300 });
    const clips = [clip({ clipId: "c1", startMs: 0, durationMs: 5000 })];
    await h.mixer.load(clips);

    for (let i = 0; i < 20; i += 1) {
      h.setAudioNow(100 + i * 10);
      h.mixer.apply(i * 10, clips, { playing: true });
    }

    expect(h.graph.sources).toHaveLength(1);
    expect(h.graph.sources[0]?.starts).toHaveLength(1);
  });
});

describe("B4 lookahead 生效", () => {
  it("t=0、clip 起点 200ms、lookaheadMs=300 → 立刻排上 start(200, 0, 1000)", async () => {
    const h = harness({ lookaheadMs: 300 });
    const clips = [clip({ clipId: "c1", startMs: 200, durationMs: 1000 })];
    await h.mixer.load(clips);

    h.setAudioNow(0);
    h.mixer.apply(0, clips, { playing: true });

    expect(h.graph.sources[0]?.starts[0]).toEqual({ whenMs: 200, offsetMs: 0, durationMs: 1000 });
  });

  it("lookaheadMs=100 → 不排，scheduled 仍为 0", async () => {
    const h = harness({ lookaheadMs: 100 });
    const clips = [clip({ clipId: "c1", startMs: 200, durationMs: 1000 })];
    await h.mixer.load(clips);

    h.setAudioNow(0);
    h.mixer.apply(0, clips, { playing: true });

    expect(h.graph.sources).toHaveLength(0);
    expect(h.mixer.counters().scheduled).toBe(0);
  });
});

describe("B5 迟到要跳相位", () => {
  it("t 已走过 clip 起点 100ms 才第一次 apply → offset=100、dur 相应缩短", async () => {
    const h = harness({ lookaheadMs: 300 });
    const clips = [clip({ clipId: "c1", startMs: 0, durationMs: 1000 })];
    await h.mixer.load(clips);

    h.setAudioNow(500);
    h.mixer.apply(100, clips, { playing: true });

    expect(h.graph.sources[0]?.starts[0]).toEqual({ whenMs: 500, offsetMs: 100, durationMs: 900 });
  });
});

describe("B6′ 淡入淡出 4 事件（只断言相对关系）", () => {
  it("值序列 0 → gain → gain → 0；时刻非严格递增；两段长度精确", async () => {
    const h = harness({ lookaheadMs: 300 });
    const clips = [
      clip({ clipId: "c1", startMs: 0, durationMs: 1000, fadeInMs: 200, fadeOutMs: 300, gain: 0.5 }),
    ];
    await h.mixer.load(clips);

    h.setAudioNow(0);
    h.mixer.apply(0, clips, { playing: true });

    const gain = h.graph.gains[0];
    const ramps = gain?.ramps ?? [];
    expect(ramps.map((e) => e.value)).toEqual([0, 0.5, 0.5, 0]);
    expect(gain?.setCalls).toBe(1);

    const times = ramps.map((e) => e.atMs);
    const t0 = times[0] ?? 0;
    const t1 = times[1] ?? 0;
    const t2 = times[2] ?? 0;
    const t3 = times[3] ?? 0;
    expect(t1 >= t0).toBe(true);
    expect(t2 >= t1).toBe(true);
    expect(t3 >= t2).toBe(true);
    expect(t1 - t0).toBe(200);
    expect(t3 - t2).toBe(300);
  });
});

describe("B7 fade 超长要减半", () => {
  it("fadeIn=400、fadeOut=400、duration=500 → 各 clamp 到 250，clampedFades===1", async () => {
    const h = harness({ lookaheadMs: 300 });
    const clips = [
      clip({ clipId: "c1", startMs: 0, durationMs: 500, fadeInMs: 400, fadeOutMs: 400, gain: 0.5 }),
    ];
    await h.mixer.load(clips);

    h.setAudioNow(0);
    h.mixer.apply(0, clips, { playing: true });

    const ramps = h.graph.gains[0]?.ramps ?? [];
    const times = ramps.map((e) => e.atMs);
    expect((times[1] ?? 0) - (times[0] ?? 0)).toBe(250);
    expect((times[3] ?? 0) - (times[2] ?? 0)).toBe(250);
    expect(h.mixer.counters().clampedFades).toBe(1);
  });
});

describe("B8′ 停源不硬停（每条停止路径）", () => {
  it("seek：hold → 衰减 → 衰减终点 stop", async () => {
    const h = harness({ lookaheadMs: 300 });
    const clips = [clip({ clipId: "c1", startMs: 0, durationMs: 1000 })];
    await h.mixer.load(clips);
    h.setAudioNow(0);
    h.mixer.apply(0, clips, { playing: true });

    h.setAudioNow(500);
    h.mixer.seek(500);

    expectSoftStop(h.graph.gains[0], h.graph.sources[0]);
  });

  it("pause：hold → 衰减 → 衰减终点 stop，并 suspend 图", async () => {
    const h = harness({ lookaheadMs: 300 });
    const clips = [clip({ clipId: "c1", startMs: 0, durationMs: 1000 })];
    await h.mixer.load(clips);
    h.setAudioNow(0);
    h.mixer.apply(0, clips, { playing: true });

    h.setAudioNow(500);
    h.mixer.pause();

    expectSoftStop(h.graph.gains[0], h.graph.sources[0]);
    expect(h.graph.suspendCalls).toBe(1);
  });

  it("destroy：hold → 衰减 → 衰减终点 stop", async () => {
    const h = harness({ lookaheadMs: 300 });
    const clips = [clip({ clipId: "c1", startMs: 0, durationMs: 1000 })];
    await h.mixer.load(clips);
    h.setAudioNow(0);
    h.mixer.apply(0, clips, { playing: true });

    h.setAudioNow(500);
    h.mixer.destroy();

    expectSoftStop(h.graph.gains[0], h.graph.sources[0]);
  });

  it("裁切：clip 从列表里消失 → hold → 衰减 → 衰减终点 stop", async () => {
    const h = harness({ lookaheadMs: 300 });
    const clips = [clip({ clipId: "c1", startMs: 0, durationMs: 1000 })];
    await h.mixer.load(clips);
    h.setAudioNow(0);
    h.mixer.apply(0, clips, { playing: true });

    h.setAudioNow(500);
    h.mixer.apply(500, [], { playing: true });

    expectSoftStop(h.graph.gains[0], h.graph.sources[0]);
  });

  it("静音（playing=false）：同样走淡出，不硬停", async () => {
    const h = harness({ lookaheadMs: 300 });
    const clips = [clip({ clipId: "c1", startMs: 0, durationMs: 1000 })];
    await h.mixer.load(clips);
    h.setAudioNow(0);
    h.mixer.apply(0, clips, { playing: true });

    h.setAudioNow(500);
    h.mixer.apply(500, clips, { playing: false });

    expectSoftStop(h.graph.gains[0], h.graph.sources[0]);
  });
});

describe("B9′ realign 停源并重建", () => {
  it("realign() → resyncs===1、全部源已停、下一次 apply 重建（started 增加）", async () => {
    const h = harness({ lookaheadMs: 300 });
    const clips = [
      clip({ clipId: "c1", startMs: 0, durationMs: 1000 }),
      clip({ clipId: "c2", startMs: 100, durationMs: 1000 }),
    ];
    await h.mixer.load(clips);
    h.setAudioNow(0);
    h.mixer.apply(0, clips, { playing: true });
    expect(h.mixer.counters().started).toBe(2);

    h.setAudioNow(500);
    h.mixer.realign();

    expect(h.mixer.counters().resyncs).toBe(1);
    expect(h.graph.sources.every((s) => s.stops.length === 1)).toBe(true);

    h.mixer.apply(500, clips, { playing: true });
    expect(h.mixer.counters().started).toBe(4);
  });
});

describe("§5 停源淡出期间不排新源", () => {
  it("realign() 清空 blockedUntilAudioMs：重排不再被上一轮淡出挡住", async () => {
    const h = harness({ lookaheadMs: 300 });
    const c1 = clip({ clipId: "c1", startMs: 0, durationMs: 1000 });
    await h.mixer.load([c1]);
    h.setAudioNow(0);
    h.mixer.apply(0, [c1], { playing: true });

    h.setAudioNow(500);
    h.mixer.seek(500); // 停源 → 淡出占住 dest 到 530
    h.mixer.realign(); // 硬对齐：清空 blockedUntilAudioMs

    h.mixer.apply(500, [c1], { playing: true });
    // 没清空的话会被推到 whenMs=530、offsetMs=530、durationMs=470。
    expect(h.graph.sources[1]?.starts[0]).toEqual({ whenMs: 500, offsetMs: 500, durationMs: 500 });
  });

  it("blocked 期间多次 apply 不累积漂移：clip 只排一次，起点与相位按当次读数重算", async () => {
    const h = harness({ lookaheadMs: 300 });
    const c1 = clip({ clipId: "c1", assetId: "a1", startMs: 0, durationMs: 5000 });
    const c2 = clip({ clipId: "c2", assetId: "a2", startMs: 120, durationMs: 1000 });
    await h.mixer.load([c1, c2]);
    h.setAudioNow(0);
    h.mixer.apply(0, [c1], { playing: true });

    h.setAudioNow(100);
    h.mixer.seek(100); // c1 停源 → 淡出占住 dest 到 130

    h.mixer.apply(100, [c1, c2], { playing: true });
    h.setAudioNow(105);
    h.mixer.apply(105, [c1, c2], { playing: true });
    h.setAudioNow(110);
    h.mixer.apply(110, [c1, c2], { playing: true });

    const c2Sources = h.graph.sources.filter((s) => s.bufferId === "buf:a2");
    expect(c2Sources).toHaveLength(1);
    // c2 起点 120 落在被挡窗口里：推到 130、相位只跳 10，后面两次 apply 不得再加。
    expect(c2Sources[0]?.starts).toEqual([{ whenMs: 130, offsetMs: 10, durationMs: 990 }]);
  });
});

describe("B11 audioReading 三态", () => {
  it("图未创建 → null", () => {
    const h = harness();
    expect(h.mixer.audioReading()).toBeNull();
  });

  it("素材未 load → null", () => {
    const h = harness();
    h.setAudioNow(100);
    h.mixer.apply(0, [clip()], { playing: true });
    expect(h.mixer.audioReading()).toBeNull();
  });

  it("running 且已解码 → { seconds }", async () => {
    const h = harness();
    await h.mixer.load([clip()]);
    h.setAudioNow(100);
    h.mixer.apply(1000, [clip()], { playing: true });
    expect(h.mixer.audioReading()).toEqual({ seconds: 1 });
  });

  it("暂停 → null（返回旧读数会让时钟持续校锚）", async () => {
    const h = harness();
    await h.mixer.load([clip()]);
    h.setAudioNow(100);
    h.mixer.apply(1000, [clip()], { playing: true });
    expect(h.mixer.audioReading()).toEqual({ seconds: 1 }); // 暂停前时钟确实在读
    h.mixer.pause();
    expect(h.mixer.audioReading()).toBeNull();
  });

  it("图非 running → null", async () => {
    const h = harness();
    await h.mixer.load([clip()]);
    h.setAudioNow(100);
    h.mixer.apply(0, [clip()], { playing: true });
    h.graph.state = "suspended";
    expect(h.mixer.audioReading()).toBeNull();
  });
});

describe("生命周期与边界", () => {
  it("destroy 之后任何方法都抛 MIXER_DESTROYED", () => {
    const h = harness();
    h.mixer.destroy();

    let caught: unknown = null;
    try {
      h.mixer.counters();
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(MixerDestroyedError);
    expect((caught as MixerDestroyedError).code).toBe("MIXER_DESTROYED");
  });

  it("loadBuffer 失败不抛，failedLoads +1", async () => {
    const h = harness();
    h.graph.loadError = new Error("decode failed");
    await h.mixer.load([clip()]);
    expect(h.mixer.counters().failedLoads).toBe(1);
  });

  it("同 assetId 的两个 clip 只解码一次", async () => {
    const h = harness();
    await h.mixer.load([clip({ clipId: "c1" }), clip({ clipId: "c2" })]);
    expect(h.graph.loads).toHaveLength(1);
  });

  it("maxClips=2：三个 clip 同时在窗口内只排两个", async () => {
    const h = harness({ lookaheadMs: 300, maxClips: 2 });
    const clips = [
      clip({ clipId: "c1", startMs: 0, assetId: "a1" }),
      clip({ clipId: "c2", startMs: 10, assetId: "a2" }),
      clip({ clipId: "c3", startMs: 20, assetId: "a3" }),
    ];
    await h.mixer.load(clips);
    h.setAudioNow(0);
    h.mixer.apply(0, clips, { playing: true });

    expect(h.graph.sources).toHaveLength(2);
    expect(h.mixer.counters().started).toBe(2);
  });

  it("源自然结束（onended）→ 断开源与增益", async () => {
    const h = harness({ lookaheadMs: 300 });
    const clips = [clip({ clipId: "c1", startMs: 0, durationMs: 1000 })];
    await h.mixer.load(clips);
    h.setAudioNow(0);
    h.mixer.apply(0, clips, { playing: true });

    h.graph.sources[0]?.fireEnded();

    expect(h.graph.sources[0]?.disconnectCalls).toBe(1);
    expect(h.graph.gains[0]?.disconnectCalls).toBe(1);
  });

  it("destroy() 之后 onended 触发不得抛", async () => {
    const h = harness({ lookaheadMs: 300 });
    const clips = [clip({ clipId: "c1", startMs: 0, durationMs: 1000 })];
    await h.mixer.load(clips);
    h.setAudioNow(0);
    h.mixer.apply(0, clips, { playing: true });

    h.setAudioNow(500);
    h.mixer.destroy(); // 停源排到 530 之后，onended 还没到

    let caught: unknown = null;
    try {
      h.graph.sources[0]?.fireEnded();
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeNull();
  });
});
