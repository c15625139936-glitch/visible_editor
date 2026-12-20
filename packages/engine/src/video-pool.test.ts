/**
 * VideoPool 单测（T21 · B2–B9）。
 *
 * fake 视频把"就绪/时长/当前位置/seeked 何时到达"全交给用例摆布：
 * - seeked 不自动派发，测完 pendingSeek 挡帧（B5）与乱序丢弃（B6）；
 * - 每次 seek 的回调按注册顺序存进 seekedHandlers，用例点第几个就派发第几个。
 */
import { describe, expect, it } from "vitest";
import {
  createVideoPool,
  PoolDestroyedError,
  type VideoCreateContext,
  type VideoLayer,
  type VideoLike,
  type VideoPoolLimits,
} from "./video-pool";

class FakeVideo implements VideoLike {
  src = "";
  readyState = 2;
  durationMs = 10000;
  disposeCount = 0;
  playCalls = 0;
  pauseCalls = 0;
  readonly seekedHandlers: Array<() => void> = [];
  private readonly loadedData = new Set<() => void>();
  private readonly errors = new Set<() => void>();
  // 用注入的时钟建模“在放就自己往前走”的解码器：paused 时 currentTimeMs 静止，
  // 非 paused 时随 clock 推进。这样“容差内不 seek”才是真断言，而不是用例手动把时间推齐。
  private baseMs = 0;
  private anchor = 0;
  paused: boolean;

  constructor(
    private readonly clock: () => number,
    initialPaused = true,
  ) {
    this.paused = initialPaused;
    this.anchor = clock();
  }

  get currentTimeMs(): number {
    return this.paused ? this.baseMs : this.baseMs + (this.clock() - this.anchor);
  }
  set currentTimeMs(value: number) {
    this.baseMs = value;
    this.anchor = this.clock();
  }
  play(): void {
    this.playCalls += 1;
    if (this.paused) {
      this.baseMs = this.currentTimeMs;
      this.anchor = this.clock();
      this.paused = false;
    }
  }
  pause(): void {
    this.pauseCalls += 1;
    if (!this.paused) {
      this.baseMs = this.currentTimeMs;
      this.paused = true;
    }
  }
  dispose(): void {
    this.disposeCount += 1;
  }
  on(event: "loadeddata" | "seeked" | "error", fn: () => void): () => void {
    if (event === "seeked") {
      // 追加不删除：用例按下标逐个派发，模拟乱序到达；解绑对测试无意义，给空函数。
      this.seekedHandlers.push(fn);
      return () => undefined;
    }
    const set = event === "loadeddata" ? this.loadedData : this.errors;
    set.add(fn);
    return () => set.delete(fn);
  }
  /** 确认第 index 次 seek（乱序测试用）。 */
  confirmSeek(index: number): void {
    this.seekedHandlers[index]?.();
  }
  fireError(): void {
    for (const fn of [...this.errors]) fn();
  }
}

function harness(limits?: VideoPoolLimits, videoInit?: { initialPaused?: boolean }) {
  const created: FakeVideo[] = [];
  const ctxs: VideoCreateContext[] = [];
  let clock = 0;
  const initialPaused = videoInit?.initialPaused ?? true;
  const pool = createVideoPool(
    {
      createVideo: (ctx) => {
        ctxs.push(ctx);
        const v = new FakeVideo(() => clock, initialPaused);
        created.push(v);
        return v;
      },
      now: () => clock,
    },
    limits,
  );
  const advance = (ms: number): void => {
    clock += ms;
  };
  return { pool, created, ctxs, advance };
}

function layer(over: Partial<VideoLayer> & { layerId: string; src: string }): VideoLayer {
  return { layerStartMs: 0, mediaOffsetMs: 0, rate: 1, zIndex: 0, ...over };
}

/** 用 (src, layerId) 取回 fake（池内部按此键绑定）。 */
function videoOf(created: FakeVideo[], layerId: string, src: string): FakeVideo {
  const found = created.find((v) => v.src === `${layerId}:${src}` || v.src === src);
  if (found === undefined) throw new Error(`no fake for ${layerId}/${src}`);
  return found;
}

describe("B2 纯函数：时间决定画面", () => {
  it("同一 t 连续 plan 两次深相等；apply 后再 plan 计划不变", () => {
    const { pool } = harness();
    const layers = [layer({ layerId: "a", src: "s1", zIndex: 2 }), layer({ layerId: "b", src: "s2", zIndex: 1 })];
    const p1 = pool.plan(500, layers);
    const p2 = pool.plan(500, layers);
    expect(p1).toEqual(p2);
    pool.apply(p1);
    expect(pool.plan(500, layers)).toEqual(p1);
  });
});

describe("B3 容差内不 seek（播放态真跟走）", () => {
  it("playing=true 下连续 20 次 +16ms → seeks === 0", () => {
    const { pool, advance } = harness();
    const layers = [layer({ layerId: "a", src: "s1" })];
    let t = 0;
    // 真播放态：池首帧 play()，之后解码位随时钟自走；drift 恒为 16 < 容差。
    // 不再由用例手动把 currentTimeMs 推齐（那是上一版绿得可疑的原因）。
    for (let i = 0; i < 20; i += 1) {
      t += 16;
      advance(16);
      pool.apply(pool.plan(t, layers, { playing: true }));
    }
    expect(pool.counters().seeks).toBe(0);
  });
});

describe("B3b 暂停累积必 seek", () => {
  it("paused 静止的 fake，t 每帧 +16ms → 第 4–6 帧之间发生一次 seek", () => {
    const { pool } = harness();
    const layers = [layer({ layerId: "a", src: "s1" })];
    let t = 0;
    const seekTrace: number[] = [];
    // 不 advance 时钟、不传 playing（默认 false）→ 元素 paused，currentTimeMs 静止在 0。
    for (let i = 1; i <= 20; i += 1) {
      t += 16;
      pool.apply(pool.plan(t, layers));
      seekTrace.push(pool.counters().seeks);
    }
    // 16*4=64 ≤ 66（不 seek）；16*5=80 > 66 → 第 5 帧首次 seek（落在 4–6 窗口）。
    expect(seekTrace[3]).toBe(0);
    expect(seekTrace[4]).toBe(1);
    expect(seekTrace[5]).toBe(1);
    // 关键：容差没被小步累积绕过——静止解码位会反复超容差，总 seek 次数远不止 1。
    expect(pool.counters().seeks).toBeGreaterThanOrEqual(2);
  });
});

describe("B4 超容差必 seek", () => {
  it("一次跳 400ms → seeks === 1，currentTimeMs === round(目标)", () => {
    const { pool, created } = harness();
    const layers = [layer({ layerId: "a", src: "s1", mediaOffsetMs: 0 })];
    pool.apply(pool.plan(0, layers)); // 首次建位，目标 0，drift 0，不 seek
    const before = created.length;
    expect(before).toBe(1);
    const first = created[0];
    if (first === undefined) throw new Error("expected one fake");
    first.currentTimeMs = 0;
    pool.apply(pool.plan(400, layers)); // 目标 400，drift 400 > 66 → seek
    expect(pool.counters().seeks).toBe(1);
    expect(first.currentTimeMs).toBe(400);
  });
});

describe("B5 seek 未确认不画", () => {
  it("pending seek 时 frameFor === null；seeked 后非 null", () => {
    const { pool, created } = harness();
    const layers = [layer({ layerId: "a", src: "s1" })];
    pool.apply(pool.plan(0, layers));
    const v = created[0];
    if (v === undefined) throw new Error("expected fake");
    v.currentTimeMs = 0;
    pool.apply(pool.plan(400, layers)); // seek → pendingSeek
    expect(pool.frameFor("a")).toBeNull();
    v.confirmSeek(0); // 派发 seeked
    expect(pool.frameFor("a")).not.toBeNull();
  });
});

describe("B6 乱序 seek 不画旧帧（最易漏）", () => {
  it("两次 seek，先派发第一次的迟到 seeked → 仍 null，直到第二次到达", () => {
    const { pool, created } = harness();
    const layers = [layer({ layerId: "a", src: "s1" })];
    pool.apply(pool.plan(0, layers));
    const v = created[0];
    if (v === undefined) throw new Error("expected fake");
    v.currentTimeMs = 0;
    pool.apply(pool.plan(1000, layers)); // seek#1 token=1
    pool.apply(pool.plan(2000, layers)); // seek#2 token=2（覆盖）
    expect(v.currentTimeMs).toBe(2000);
    v.confirmSeek(0); // 第一次 seeked 后到：token 1 !== seq 2 → 丢弃
    expect(pool.frameFor("a")).toBeNull();
    v.confirmSeek(1); // 第二次到达 → 就绪
    expect(pool.frameFor("a")).not.toBeNull();
    expect(v.currentTimeMs).toBe(2000); // 从未被拉回 1000
  });
});

describe("B7 4 路上限与 overflow", () => {
  it("6 层可见 → decoders 4、overflow 2、被挤层 null、不抛错", () => {
    const { pool } = harness();
    const layers = Array.from({ length: 6 }, (_, i) =>
      layer({ layerId: `L${i}`, src: `s${i}`, zIndex: i }),
    );
    const plan = pool.plan(100, layers);
    expect(() => pool.apply(plan)).not.toThrow();
    const c = pool.counters();
    expect(c.decoders).toBe(4);
    expect(c.overflow).toBe(2);
    // zIndex 最高的 4 个（L5..L2）占位，L1/L0 被挤。
    expect(pool.frameFor("L0")).toBeNull();
    expect(pool.frameFor("L1")).toBeNull();
  });
});

describe("B8 淘汰释放", () => {
  it("第 5 个新 src 需要位子 → 最久未见的 dispose 一次，decoders 仍 4", () => {
    const { pool, created } = harness();
    const frame1 = ["a", "b", "c", "d"].map((id) => layer({ layerId: id, src: `s-${id}` }));
    pool.apply(pool.plan(0, frame1));
    expect(pool.counters().decoders).toBe(4);
    // 换帧：a 消失，e 新进来（b/c/d 保留）。e 需要位子 → 淘汰 a。
    const frame2 = ["b", "c", "d", "e"].map((id) => layer({ layerId: id, src: `s-${id}` }));
    pool.apply(pool.plan(1000, frame2));
    const c = pool.counters();
    expect(c.disposed).toBe(1);
    expect(c.decoders).toBe(4);
    const aVideo = videoOf(created, "a", "s-a");
    expect(aVideo.disposeCount).toBe(1);
  });
});

describe("B9 生命周期", () => {
  it("destroy 后 plan 抛 POOL_DESTROYED；destroy 两次幂等", () => {
    const { pool } = harness();
    pool.destroy();
    expect(() => pool.plan(0, [])).toThrowError(PoolDestroyedError);
    expect(() => pool.destroy()).not.toThrow();
  });
});

describe("B11 play/pause 归池", () => {
  it("playing=true 20 帧 +16ms → seeks===0 且 play() 恰好 1 次", () => {
    const { pool, created, advance } = harness();
    const layers = [layer({ layerId: "a", src: "s1" })];
    let t = 0;
    for (let i = 0; i < 20; i += 1) {
      t += 16;
      advance(16);
      pool.apply(pool.plan(t, layers, { playing: true }));
    }
    const v = created[0];
    if (v === undefined) throw new Error("expected fake");
    expect(pool.counters().seeks).toBe(0);
    expect(v.playCalls).toBe(1); // 只在跃变那一帧调，不每帧调
  });

  it("playing=false（元素在放）→ seeks>=1 且 pause() 1 次", () => {
    // 元素初始就在放（paused=false）；宿主声明暂停 → 池 pause() 一次，之后静止累积到超容差→ seek。
    const { pool, created } = harness(undefined, { initialPaused: false });
    const layers = [layer({ layerId: "a", src: "s1" })];
    let t = 0;
    for (let i = 0; i < 20; i += 1) {
      t += 16;
      pool.apply(pool.plan(t, layers, { playing: false })); // 不 advance 时钟
    }
    const v = created[0];
    if (v === undefined) throw new Error("expected fake");
    expect(v.pauseCalls).toBe(1);
    expect(pool.counters().seeks).toBeGreaterThanOrEqual(1);
  });
});

describe("prefetch 与 error 兜底", () => {
  it("预载占满后返回 0，不 seek", () => {
    const { pool, created } = harness();
    const layers = Array.from({ length: 6 }, (_, i) => layer({ layerId: `P${i}`, src: `p${i}`, layerStartMs: i * 100 }));
    const loaded = pool.prefetch(0, layers);
    expect(loaded).toBe(4);
    expect(pool.counters().decoders).toBe(4);
    // 预载不 seek：没有 fake 进入 pendingSeek（无 seeked 回调注册）。
    expect(created.every((v) => v.seekedHandlers.length === 0)).toBe(true);
  });

  it("error 事件后该层 frameFor 恒 null，不重试", () => {
    const { pool, created } = harness();
    const layers = [layer({ layerId: "a", src: "s1" })];
    pool.apply(pool.plan(0, layers));
    const v = created[0];
    if (v === undefined) throw new Error("expected fake");
    v.fireError();
    expect(pool.frameFor("a")).toBeNull();
    expect(pool.counters().seeks).toBe(0);
  });

  it("上界越界（target > duration）不 clamp，判 null", () => {
    const { pool, created } = harness();
    const layers = [layer({ layerId: "a", src: "s1", layerStartMs: 0, mediaOffsetMs: 0 })];
    pool.apply(pool.plan(0, layers));
    const v = created[0];
    if (v === undefined) throw new Error("expected fake");
    v.durationMs = 500;
    v.currentTimeMs = 0;
    pool.apply(pool.plan(900, layers)); // target 900 > duration 500
    v.confirmSeek(0); // 即便 seek 完成，也越界
    expect(pool.frameFor("a")).toBeNull();
  });
});

describe("B12 工厂上下文（CHG-037 D6）", () => {
  it("新建槽位时 createVideo 收到的 ctx 恰为 { layerId, src }", () => {
    const { pool, ctxs } = harness();
    pool.apply(
      pool.plan(0, [
        layer({ layerId: "L1", src: "https://cdn.test/a.mp4", zIndex: 3 }),
        layer({ layerId: "L2", src: "https://cdn.test/b.mp4", zIndex: 2 }),
      ]),
    );
    // 每路新建都拿到与槽位分配键一致的上下文，不多不少两个字段。
    expect(ctxs).toHaveLength(2);
    expect(ctxs[0]).toEqual({ layerId: "L1", src: "https://cdn.test/a.mp4" });
    expect(ctxs[1]).toEqual({ layerId: "L2", src: "https://cdn.test/b.mp4" });
    // 键的精确性：不能混入其它字段，也不能把 zIndex 之类塞进去。
    expect(Object.keys(ctxs[0] ?? {}).sort()).toEqual(["layerId", "src"]);
  });

  it("命中既有槽位不重复建工厂：同 (layerId, src) 二次 apply 不再调 createVideo", () => {
    const { pool, ctxs } = harness();
    const layers = [layer({ layerId: "L1", src: "s1" })];
    pool.apply(pool.plan(0, layers));
    pool.apply(pool.plan(16, layers)); // 同键，复用槽位
    expect(ctxs).toHaveLength(1);
  });
});

describe("B13 工厂可返回 null（CHG-037 D7）", () => {
  it("工厂返回 null：该层本帧不可用，不占槽位、不建游离元素，登记后下一帧成功", () => {
    let registered = false;
    const created: FakeVideo[] = [];
    let clock = 0;
    const pool = createVideoPool({
      createVideo: () => {
        if (!registered) return null;
        const v = new FakeVideo(() => clock, true);
        created.push(v);
        return v;
      },
      now: () => clock,
    });
    const layers = [layer({ layerId: "L1", src: "s1" })];

    pool.apply(pool.plan(0, layers));
    expect(pool.counters().decoders).toBe(0); // 没占槽位
    expect(created).toHaveLength(0); // 也没有游离元素被建出来
    expect(pool.frameFor("L1")).toBeNull(); // 本帧不可用

    registered = true; // 该层挂载并 register 到位后再试
    pool.apply(pool.plan(0, layers));
    expect(pool.counters().decoders).toBe(1);
    expect(created).toHaveLength(1);
  });

  it("prefetch 遇 null：不占位、不计 loaded", () => {
    const pool = createVideoPool({ createVideo: () => null, now: () => 0 });
    const loaded = pool.prefetch(0, [layer({ layerId: "L1", src: "s1" })]);
    expect(loaded).toBe(0);
    expect(pool.counters().decoders).toBe(0);
  });

  it("droppedFrames 单帧只 +1：apply 计一次，frameFor 不再计数", () => {
    const pool = createVideoPool({ createVideo: () => null, now: () => 0 });
    const layers = [layer({ layerId: "L1", src: "s1" })];
    pool.apply(pool.plan(0, layers));
    expect(pool.counters().droppedFrames).toBe(1);
    expect(pool.frameFor("L1")).toBeNull();
    expect(pool.counters().droppedFrames).toBe(1); // frameFor 不得再计
  });
});

/**
 * 导出模式（CHG-040）。
 *
 * 导出是逐帧一次性取图，没有“上一次位置”可利用：容差内不 seek 就是把上一帧当本帧；
 * 而 seek 落点常落在相邻帧时间戳上，按漂移判可画会永远判不可画（实测 4 个空白帧）。
 * 所以导出模式两条语义一起换：非零漂移必 seek + 只认 seeked 与 readyState。
 */
describe("导出模式（CHG-040）", () => {
  const steps = [0, 16, 32, 48];

  it("每帧必 seek：漂移全在 66ms 容差内也逐帧 seek（首帧漂移为 0 不 seek）", () => {
    const { pool } = harness({ exportMode: true });
    const layers = [layer({ layerId: "a", src: "s1" })];
    for (const t of steps) pool.apply(pool.plan(t, layers));
    // 4 帧里首帧目标 0、位置 0 → 不 seek；后 3 帧漂移 16/32/48。
    expect(pool.counters().seeks).toBe(3);
  });

  it("同一串帧在播放语义下 seeks === 0（反证：判据会红）", () => {
    const { pool } = harness();
    const layers = [layer({ layerId: "a", src: "s1" })];
    for (const t of steps) pool.apply(pool.plan(t, layers));
    expect(pool.counters().seeks).toBe(0);
  });

  it("不以漂移判可画：seek 落点偏到相邻帧时间戳仍然可画", () => {
    const { pool, created } = harness({ exportMode: true, seekToleranceMs: 0.001 });
    const layers = [layer({ layerId: "a", src: "s1" })];
    pool.apply(pool.plan(0, layers));
    const v = created[0];
    if (v === undefined) throw new Error("expected fake");
    pool.apply(pool.plan(400, layers));
    v.confirmSeek(0);
    v.currentTimeMs = 360; // 落点偏 40ms，远超 1µs 容差
    expect(pool.frameFor("a")).not.toBeNull();
  });

  it("播放语义下同样的落点判不可画（反证）", () => {
    const { pool, created } = harness({ seekToleranceMs: 0.001 });
    const layers = [layer({ layerId: "a", src: "s1" })];
    pool.apply(pool.plan(0, layers));
    const v = created[0];
    if (v === undefined) throw new Error("expected fake");
    pool.apply(pool.plan(400, layers));
    v.confirmSeek(0);
    v.currentTimeMs = 360;
    expect(pool.frameFor("a")).toBeNull();
  });

  it("仍以 seeked 为准：pending seek 时不可画，确认后才可画", () => {
    const { pool, created } = harness({ exportMode: true });
    const layers = [layer({ layerId: "a", src: "s1" })];
    pool.apply(pool.plan(0, layers));
    const v = created[0];
    if (v === undefined) throw new Error("expected fake");
    pool.apply(pool.plan(400, layers));
    expect(pool.frameFor("a")).toBeNull();
    v.confirmSeek(0);
    expect(pool.frameFor("a")).not.toBeNull();
  });

  it("仍以 readyState 为准：readyState < 2 不可画", () => {
    const { pool, created } = harness({ exportMode: true });
    const layers = [layer({ layerId: "a", src: "s1" })];
    pool.apply(pool.plan(0, layers));
    const v = created[0];
    if (v === undefined) throw new Error("expected fake");
    v.readyState = 1;
    expect(pool.frameFor("a")).toBeNull();
  });

  it("越界仍然是显式空白，不因导出模式变成可画", () => {
    const { pool, created } = harness({ exportMode: true });
    const layers = [layer({ layerId: "a", src: "s1" })];
    pool.apply(pool.plan(0, layers));
    const v = created[0];
    if (v === undefined) throw new Error("expected fake");
    v.durationMs = 500;
    pool.apply(pool.plan(900, layers));
    v.confirmSeek(0);
    expect(pool.frameFor("a")).toBeNull();
  });

  it("limits() 把 exportMode 暴露给宿主", () => {
    const { pool } = harness({ exportMode: true });
    expect(pool.limits().exportMode).toBe(true);
    expect(harness().pool.limits().exportMode).toBe(false);
  });
});

describe("E-04 素材内终点（mediaEndMs）", () => {
  it("未到终点可画，越过终点 target 为 null 且 frameFor 不可画", () => {
    const { pool, created } = harness();
    const layers = [layer({ layerId: "a", src: "s1", mediaEndMs: 3000 })];
    pool.apply(pool.plan(2999, layers));
    const v = created[0];
    if (v === undefined) throw new Error("expected fake");
    v.currentTimeMs = 2999;
    v.confirmSeek(0);
    expect(pool.frameFor("a")).not.toBeNull();

    const plan = pool.plan(3000, layers);
    expect(plan.layers[0]?.targetMediaTimeMs).toBeNull();
    pool.apply(plan);
    expect(pool.frameFor("a")).toBeNull();
  });

  it("终点在 plan 阶段就判掉：越界帧不发起 seek（计划层为 null，无 pending）", () => {
    const { pool, created } = harness();
    const layers = [layer({ layerId: "a", src: "s1", mediaEndMs: 1000 })];
    pool.apply(pool.plan(500, layers));
    const v = created[0];
    if (v === undefined) throw new Error("expected fake");
    v.currentTimeMs = 500;
    const seeksBefore = pool.counters().seeks;
    pool.apply(pool.plan(1500, layers));
    expect(pool.counters().seeks).toBe(seeksBefore);
    expect(pool.frameFor("a")).toBeNull();
  });

  it("终点与素材时长取小：终点更早则按终点判空白", () => {
    const { pool, created } = harness();
    const layers = [layer({ layerId: "a", src: "s1", mediaEndMs: 2000 })];
    pool.apply(pool.plan(0, layers));
    const v = created[0];
    if (v === undefined) throw new Error("expected fake");
    v.durationMs = 10000;
    expect(pool.plan(2500, layers).layers[0]?.targetMediaTimeMs).toBeNull();
  });

  it("缺席 mediaEndMs 时不设素材内上界（行为与加字段前一致）", () => {
    const { pool, created } = harness();
    const layers = [layer({ layerId: "a", src: "s1" })];
    pool.apply(pool.plan(0, layers));
    const v = created[0];
    if (v === undefined) throw new Error("expected fake");
    v.durationMs = 10000;
    expect(pool.plan(9000, layers).layers[0]?.targetMediaTimeMs).toBe(9000);
  });

  it("rate 与 mediaEndMs 同用时按素材时间判界（文档时间 1000 × 2 = 素材 2000 越过终点）", () => {
    const { pool } = harness();
    const layers = [layer({ layerId: "a", src: "s1", rate: 2, mediaOffsetMs: 500, mediaEndMs: 2000 })];
    // 500 + 500×2 = 1500；749 → 1998；750 → 2000，终点是**不含**上界，正好踩线即空白
    expect(pool.plan(500, layers).layers[0]?.targetMediaTimeMs).toBe(1500);
    expect(pool.plan(749, layers).layers[0]?.targetMediaTimeMs).toBe(1998);
    expect(pool.plan(750, layers).layers[0]?.targetMediaTimeMs).toBeNull();
    expect(pool.plan(751, layers).layers[0]?.targetMediaTimeMs).toBeNull();
  });
});
