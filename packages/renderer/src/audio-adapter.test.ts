/**
 * Web Audio 适配器用例（T22 · 派发书 §13.4）。
 *
 * 环境是 Node，仓库不给 renderer 测试引 jsdom（与 video-adapter.test.ts 同一条纪律）。
 * 这里注入一个鸭子类型的假上下文（记录参数自动化事件与节点调用），不需要真 AudioContext。
 *
 * 三组：
 * - 4 事件 / 3 事件**原样透传**：用产品的 `createMixer` 驱动适配器，断言底层参数节点收到的
 *   事件个数、顺序与秒级时刻（毫秒 → 秒只做除以 1000，适配器不改个数、不改顺序）；
 * - state 判定：宿主状态 → Mixer 认的三态；
 * - audioReading 三态：这是 Mixer 自己的契约（§12.3），适配器只提供 state 与读数，
 *   所以经 `createMixer` 走产品链路验证，而不是在适配器里再写一份。
 *
 * 断言一律用字面量（40 号规则：期望值不取实现里的常量）。
 */
import { describe, expect, it } from "vitest";
import { createMixer, type AudioClipSpec } from "@repo/engine";
import {
  createAudioAdapter,
  type AudioAdapterContext,
  type AudioBufferLike,
  type AudioBufferSourceLike,
  type AudioGainNodeLike,
  type AudioNodeLike,
  type AudioParamLike,
} from "./audio-adapter";

interface RampEvent {
  readonly value: number;
  readonly atSec: number;
}

class FakeParam implements AudioParamLike {
  current = 1;
  readonly writes: number[] = [];
  readonly ramps: RampEvent[] = [];

  get value(): number {
    return this.current;
  }

  set value(v: number) {
    this.current = v;
    this.writes.push(v);
  }

  linearRampToValueAtTime(value: number, endTime: number): void {
    this.ramps.push({ value, atSec: endTime });
  }
}

class FakeGainNode implements AudioGainNodeLike {
  readonly gain = new FakeParam();
  readonly connects: AudioNodeLike[] = [];
  disconnectCalls = 0;

  connect(destination: AudioNodeLike): void {
    this.connects.push(destination);
  }

  disconnect(): void {
    this.disconnectCalls += 1;
  }
}

class FakeSourceNode implements AudioBufferSourceLike {
  buffer: AudioBufferLike | null = null;
  readonly starts: Array<{ when: number; offset: number; duration: number | null }> = [];
  readonly stops: number[] = [];
  readonly connects: AudioNodeLike[] = [];
  disconnectCalls = 0;
  private readonly ended = new Set<() => void>();

  connect(destination: AudioNodeLike): void {
    this.connects.push(destination);
  }

  disconnect(): void {
    this.disconnectCalls += 1;
  }

  start(when?: number, offset?: number, duration?: number): void {
    this.starts.push({ when: when ?? 0, offset: offset ?? 0, duration: duration ?? null });
  }

  stop(when?: number): void {
    this.stops.push(when ?? 0);
  }

  addEventListener(type: "ended", listener: () => void): void {
    if (type === "ended") this.ended.add(listener);
  }

  removeEventListener(type: "ended", listener: () => void): void {
    if (type === "ended") this.ended.delete(listener);
  }

  fireEnded(): void {
    for (const fn of [...this.ended]) fn();
  }
}

class FakeContext implements AudioAdapterContext {
  currentTime = 0;
  state = "running";
  readonly destination: AudioNodeLike = {
    connect(): void {},
    disconnect(): void {},
  };
  readonly gains: FakeGainNode[] = [];
  readonly sources: FakeSourceNode[] = [];
  decodeCalls = 0;
  decodeError: Error | null = null;

  createGain(): AudioGainNodeLike {
    const g = new FakeGainNode();
    this.gains.push(g);
    return g;
  }

  createBufferSource(): AudioBufferSourceLike {
    const s = new FakeSourceNode();
    this.sources.push(s);
    return s;
  }

  decodeAudioData(bytes: ArrayBuffer): Promise<AudioBufferLike> {
    this.decodeCalls += 1;
    if (this.decodeError !== null) return Promise.reject(this.decodeError);
    return Promise.resolve({
      length: bytes.byteLength,
      sampleRate: 48000,
      duration: bytes.byteLength / 48000,
    });
  }
}

function setup(stopFadeMs = 30) {
  const ctx = new FakeContext();
  let factoryCalls = 0;
  const adapter = createAudioAdapter(
    () => {
      factoryCalls += 1;
      return ctx;
    },
    { fetchBytes: () => Promise.resolve(new ArrayBuffer(8)) },
  );
  const mixer = createMixer(
    { audioNowMs: adapter.audioNowMs, createGraph: adapter.createGraph },
    { lookaheadMs: 300, stopFadeMs },
  );
  return {
    ctx,
    adapter,
    mixer,
    get factoryCalls(): number {
      return factoryCalls;
    },
  };
}

function clip(over: Partial<AudioClipSpec> = {}): AudioClipSpec {
  return {
    clipId: "c1",
    assetId: "a1",
    src: "https://cdn.test/a.wav",
    startMs: 0,
    durationMs: 1000,
    fadeInMs: 200,
    fadeOutMs: 300,
    gain: 0.5,
    ...over,
  };
}

describe("4 事件 / 3 事件原样透传", () => {
  it("clip 排程：setGain 只写一次当前值，随后 4 个线性 ramp 事件（秒 = 毫秒 / 1000）", async () => {
    const h = setup();
    await h.mixer.load([clip()]);
    h.ctx.currentTime = 0.5;
    h.mixer.apply(0, [clip()], { playing: true });

    const gain = h.ctx.gains[0];
    expect(gain?.gain.writes).toEqual([0.5, 0]); // 建源那一次 setGain，之后再没有写过当前值
    expect(gain?.gain.ramps).toEqual([
      { value: 0, atSec: 0.5 },
      { value: 0.5, atSec: 0.7 },
      { value: 0.5, atSec: 1.2 },
      { value: 0, atSec: 1.5 },
    ]);
    expect(h.ctx.sources[0]?.starts).toEqual([{ when: 0.5, offset: 0, duration: 1 }]);
    expect(h.ctx.sources[0]?.stops).toEqual([]); // 适配器不排停源
  });

  it("停源：hold → 衰减 → 衰减终点 stop（秒级精确），此后仍不再写当前值", async () => {
    const h = setup();
    await h.mixer.load([clip()]);
    h.ctx.currentTime = 0.5;
    h.mixer.apply(0, [clip()], { playing: true });

    h.ctx.currentTime = 1;
    h.mixer.seek(1000);

    const gain = h.ctx.gains[0];
    const ramps = gain?.gain.ramps ?? [];
    expect(ramps.slice(-2)).toEqual([
      { value: 0.5, atSec: 1 },
      { value: 0, atSec: 1.03 },
    ]);
    expect(h.ctx.sources[0]?.stops).toEqual([1.03]);
    expect(gain?.gain.writes).toEqual([0.5, 0]);
  });

  it("stopFadeMs=0 对照组：hold 与衰减同刻，仍在衰减终点 stop", async () => {
    const h = setup(0);
    await h.mixer.load([clip()]);
    h.ctx.currentTime = 0.5;
    h.mixer.apply(0, [clip()], { playing: true });

    h.ctx.currentTime = 1;
    h.mixer.seek(1000);

    const ramps = h.ctx.gains[0]?.gain.ramps ?? [];
    expect(ramps.slice(-2)).toEqual([
      { value: 0.5, atSec: 1 },
      { value: 0, atSec: 1 },
    ]);
    expect(h.ctx.sources[0]?.stops).toEqual([1]);
  });

  it("onended 返回的解绑函数真的摘掉监听", () => {
    const h = setup();
    const graph = h.adapter.createGraph();
    const dest = graph.createGain(1);
    const source = graph.createSource("b1", dest);

    let fired = 0;
    const off = source.onended(() => {
      fired += 1;
    });
    h.ctx.sources[0]?.fireEnded();
    expect(fired).toBe(1);

    off();
    h.ctx.sources[0]?.fireEnded();
    expect(fired).toBe(1);
  });
});

describe("state 判定", () => {
  it("running / closed 直通；suspended 与 interrupted 归为 suspended", () => {
    const h = setup();
    const graph = h.adapter.createGraph();

    h.ctx.state = "running";
    expect(graph.state).toBe("running");
    h.ctx.state = "closed";
    expect(graph.state).toBe("closed");
    h.ctx.state = "suspended";
    expect(graph.state).toBe("suspended");
    h.ctx.state = "interrupted";
    expect(graph.state).toBe("suspended");
  });

  it("currentTimeMs = currentTime × 1000", () => {
    const h = setup();
    const graph = h.adapter.createGraph();
    h.ctx.currentTime = 0.25;
    expect(graph.currentTimeMs).toBe(250);
  });
});

describe("audioReading 三态（经 Mixer 走产品链路）", () => {
  it("图未创建 → null，且适配器没有抢跑建上下文", () => {
    const h = setup();
    expect(h.mixer.audioReading()).toBeNull();
    expect(h.factoryCalls).toBe(0);
    expect(h.adapter.counters().contextCreations).toBe(0);
  });

  it("素材未 load → null", () => {
    const h = setup();
    h.ctx.currentTime = 0.5;
    h.mixer.apply(0, [clip()], { playing: true });
    expect(h.mixer.audioReading()).toBeNull();
  });

  it("running 且已解码 → { seconds }", async () => {
    const h = setup();
    await h.mixer.load([clip()]);
    h.ctx.currentTime = 0.25;
    h.mixer.apply(0, [clip()], { playing: true });
    expect(h.mixer.audioReading()).toEqual({ seconds: 0.25 });
  });

  it("暂停 → null（返回旧读数会让时钟持续校锚）", async () => {
    const h = setup();
    await h.mixer.load([clip()]);
    h.ctx.currentTime = 0.25;
    h.mixer.apply(0, [clip()], { playing: true });
    expect(h.mixer.audioReading()).toEqual({ seconds: 0.25 }); // 暂停前时钟确实在读
    h.mixer.pause();
    expect(h.mixer.audioReading()).toBeNull();
  });

  it("上下文非 running → null", async () => {
    const h = setup();
    await h.mixer.load([clip()]);
    h.ctx.currentTime = 0.25;
    h.mixer.apply(0, [clip()], { playing: true });
    h.ctx.state = "suspended";
    expect(h.mixer.audioReading()).toBeNull();
  });
});

describe("解码与错装配可见性", () => {
  it("同 assetId 二次 loadBuffer 命中缓存，只解码一次", async () => {
    const h = setup();
    const graph = h.adapter.createGraph();
    await graph.loadBuffer("a1", "https://cdn.test/a.wav");
    await graph.loadBuffer("a1", "https://cdn.test/a.wav");
    expect(h.ctx.decodeCalls).toBe(1);
    expect(h.adapter.counters().decoded).toBe(1);
  });

  it("解码失败不缓存：第二次 load 会重新解码，Mixer 记 failedLoads", async () => {
    const h = setup();
    h.ctx.decodeError = new Error("decode failed");
    await h.mixer.load([clip()]);
    expect(h.mixer.counters().failedLoads).toBe(1);

    h.ctx.decodeError = null;
    await h.mixer.load([clip()]);
    expect(h.ctx.decodeCalls).toBe(2);
    expect(h.adapter.counters().decoded).toBe(1);
  });

  it("未解码的 bufferId → 源静音但不抛，计入 missingBuffers", () => {
    const h = setup();
    const graph = h.adapter.createGraph();
    const dest = graph.createGain(0.5);
    const source = graph.createSource("never-loaded", dest);

    expect(source).toBeDefined();
    expect(h.ctx.sources[0]?.buffer).toBeNull();
    expect(h.ctx.sources[0]?.starts).toEqual([]); // 适配器不替 Mixer 起播
    expect(h.adapter.counters().missingBuffers).toBe(1);
  });

  it("不认识的 dest → 源不接任何节点，计入 unknownDestinations", () => {
    const h = setup();
    const graph = h.adapter.createGraph();
    const stranger = { setGain(): void {}, rampTo(): void {}, disconnect(): void {} };
    graph.createSource("b1", stranger);

    expect(h.ctx.sources[0]?.connects).toEqual([]);
    expect(h.adapter.counters().unknownDestinations).toBe(1);
  });
});
