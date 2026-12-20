/**
 * renderToCanvas 用例（X07 验收）。
 *
 * node 环境、不引 jsdom：被注入替身的只有"标记 → 位图"这一步（paintFrame），
 * 建树与序列化入参仍然真跑——renderToStaticMarkup 在 node 里就能出字符串，
 * 所以未知类型兜底、素材解析次数这些结论都落在真实代码路径上。
 *
 * resolveFrame 用 @repo/engine 的 locateFrame + resolveScene 组装，宿主侧接线
 * 一模一样（CHG-017：文档由宿主柯里化绑好，resolver 只收 t；engine 只在
 * devDependencies 里，产物无运行时边）。
 */
import { afterEach, describe, expect, it } from "vitest";
import { locateFrame, resolveScene } from "@repo/engine";
import { createElement } from "@repo/element-spec";
import { SCHEMA_VERSION } from "@repo/schema";
import type { Doc, Element, Scene } from "@repo/schema";
import {
  renderToCanvas,
  resolvePoolFrame,
  setPaintFrameForTests,
  SNAPSHOT_DATA_URL_MAX_LENGTH,
  assertSnapshotUrlWithinLimit,
  type OffscreenVideoCounters,
  type PaintInput,
  type ResolveFrame,
} from "./renderToCanvas";
import { planFrames } from "./frames";
import type {
  VideoFramePlan,
  VideoLayerInput,
  VideoPoolDepsLike,
  VideoPoolLike,
} from "./video-adapter";

/**
 * 全局毫秒 → 命中场景 + 快照。文档在工厂里绑好（宿主柯里化的可执行版本）；
 * 传 getter 的形式的唯用途是让同一个 resolver 实例服务多个 doc（串味用例）。
 */
function makeResolveFrame(docOrGetter: Doc | (() => Doc)): ResolveFrame {
  const get = typeof docOrGetter === "function" ? docOrGetter : () => docOrGetter;
  return (t) => {
    const doc = get();
    const frame = locateFrame(doc, t);
    if (frame === null) return null;
    const scene = doc.scenes[frame.sceneIndex];
    if (scene === undefined) return null;
    return { scene, snapshot: resolveScene(scene, frame.localT) };
  };
}

/**
 * node 里没有 ImageBitmap：renderToCanvas 只用到 close()（中断丢弃那一路），
 * 其余字段不参与逻辑。传 input 时按"位图 = 逻辑尺寸 · dpr"填上宽高，
 * 供空帧用例断言导出档确实递到了光栅化那一步。
 */
function fakeBitmap(input?: PaintInput): ImageBitmap {
  return {
    width: input ? input.width * input.dpr : 0,
    height: input ? input.height * input.dpr : 0,
    close: () => undefined,
  } as unknown as ImageBitmap;
}

function makeScene(id: string, elements: readonly Element[], background = "#FFFFFF"): Scene {
  return {
    id,
    name: `场景 ${id}`,
    duration: 100,
    background,
    elements: [...elements],
    audio: [],
    animations: [],
  };
}

function makeDoc(scenes: readonly Scene[]): Doc {
  return {
    version: SCHEMA_VERSION,
    id: "doc-1",
    title: "导出用例",
    canvas: { width: 1920, height: 1080, background: "#FFFFFF", fps: 30 },
    scenes: [...scenes],
  };
}

/** 一条 image ×2 + 一条 video（带 poster），全部覆盖整段场景 */
function mediaDoc(): Doc {
  const inScene = { timing: { start: 0, duration: 100 } };
  return makeDoc([
    makeScene("s1", [
      createElement("image", { src: "https://cdn.test/a.png", alt: "A", ...inScene }, { id: "img-a" }),
      createElement("image", { src: "https://cdn.test/b.png", alt: "B", ...inScene }, { id: "img-b" }),
      createElement(
        "video",
        {
          src: "https://cdn.test/clip.mp4",
          poster: "https://cdn.test/poster.jpg",
          ...inScene,
        },
        { id: "vid-1" },
      ),
    ]),
  ]);
}

afterEach(() => {
  setPaintFrameForTests(null);
});

describe("renderToCanvas", () => {
  it("onFrame 串行 await，慢回调期间不重入（并发恒为 1）", async () => {
    const doc = makeDoc([makeScene("s1", [createElement("text", { text: "甲", timing: { start: 0, duration: 100 } }, { id: "t1" })])]);
    const paintCalls: PaintInput[] = [];
    setPaintFrameForTests(async (input) => {
      paintCalls.push(input);
      return fakeBitmap();
    });

    let inFlight = 0;
    let maxConcurrent = 0;
    const seen: number[] = [];
    await renderToCanvas(
      doc,
      { width: 1920, height: 1080, dpr: 1, fps: 25, resolveFrame: makeResolveFrame(doc) },
      async (t) => {
        inFlight += 1;
        maxConcurrent = Math.max(maxConcurrent, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 100));
        seen.push(t);
        inFlight -= 1;
      },
    );

    expect(maxConcurrent).toBe(1);
    expect(seen).toEqual(planFrames({ duration: 100, fps: 25 }));
    expect(paintCalls).toHaveLength(seen.length);
    // 光栅化入参就是导出档位：逻辑尺寸 + dpr，逐帧一致
    expect(paintCalls[0]).toMatchObject({ width: 1920, height: 1080, dpr: 1 });
    // 每帧都是完整的场景树（只有 data-local-t 逐帧不同）
    expect(paintCalls.every((input) => input.markup.includes('data-role="scene"'))).toBe(true);
  });

  it("signal 置位后不再回调，且不再为新帧取位图", async () => {
    const doc = mediaDoc();
    const controller = new AbortController();
    let paintCount = 0;
    setPaintFrameForTests(async () => {
      paintCount += 1;
      return fakeBitmap();
    });

    const seen: number[] = [];
    await renderToCanvas(
      doc,
      { width: 640, height: 360, dpr: 2, fps: 25, resolveFrame: makeResolveFrame(doc), signal: controller.signal },
      async (t) => {
        seen.push(t);
        if (seen.length === 2) controller.abort();
      },
    );

    // 3 帧的序列在第 2 帧后被截断
    expect(seen).toHaveLength(2);
    expect(paintCount).toBe(2);
  });

  it("每个唯一素材 URL 只解析一次，且解析结果进入标记", async () => {
    const doc = mediaDoc();
    const calls: string[] = [];
    const markups: string[] = [];
    setPaintFrameForTests(async (input) => {
      markups.push(input.markup);
      return fakeBitmap();
    });

    await renderToCanvas(
      doc,
      {
        width: 1280,
        height: 720,
        dpr: 1,
        fps: 25,
        resolveFrame: makeResolveFrame(doc),
        resolveAsset: (url) => {
          calls.push(url);
          return `local/${url.split("/").pop() ?? url}`;
        },
      },
      async () => undefined,
    );

    // 3 帧 × 3 个素材，但去重后只有 4 个唯一 URL（含 poster）
    expect(calls).toEqual([
      "https://cdn.test/a.png",
      "https://cdn.test/b.png",
      "https://cdn.test/clip.mp4",
      "https://cdn.test/poster.jpg",
    ]);
    expect(markups).toHaveLength(3);
    expect(markups[0]).toContain('src="local/a.png"');
    expect(markups[0]).toContain('src="local/clip.mp4"');
    expect(markups[0]).toContain('poster="local/poster.jpg"');
    // 原始 URL 不再出现在标记里
    expect(markups[0]).not.toContain("https://cdn.test/a.png");
  });

  it("带 transition 的帧走 TransitionStage，两层都进标记（导出与播放页同一个组件）", async () => {
    const doc = makeDoc([
      makeScene("s1", [createElement("text", { text: "上一幕", timing: { start: 0, duration: 100 } }, { id: "a" })]),
      makeScene("s2", [createElement("text", { text: "这一幕", timing: { start: 0, duration: 100 } }, { id: "b" })]),
    ]);
    const markups: string[] = [];
    setPaintFrameForTests(async (input) => {
      markups.push(input.markup);
      return fakeBitmap();
    });

    const base = makeResolveFrame(doc);
    await renderToCanvas(
      doc,
      {
        width: 1920,
        height: 1080,
        dpr: 1,
        // fps=10 让 200ms 的文档正好落到 t=0 与 t=100 两帧：第二帧起才在转场里
        fps: 10,
        resolveFrame: (t) => {
          const target = base(t);
          if (target === null) return null;
          // 只有第二幕（t ≥ 100）才给转场
          if (t < 100) return target;
          return {
            ...target,
            transition: {
              kind: "fade",
              progress: 0.5,
              fromScene: doc.scenes[0] as (typeof doc.scenes)[number],
              fromSnapshot: { localT: 100, elements: [] },
            },
          };
        },
      },
      async () => undefined,
    );

    expect(markups).toHaveLength(2);
    // 第一帧：普通场景标记，不出现转场容器
    expect(markups[0]).not.toContain('data-role="transition-stage"');
    // 第二帧：转场容器 + 两层 + 进度
    expect(markups[1]).toContain('data-role="transition-stage"');
    expect(markups[1]).toContain('data-kind="fade"');
    expect(markups[1]).toContain('data-progress="0.5"');
    expect(markups[1]).toContain('data-role="transition-from"');
    expect(markups[1]).toContain('data-role="transition-to"');
  });

  it("未知 type 在导出路径上同样走灰块，不抛错", async () => {
    const rogue = {
      ...createElement("text", { text: "来自新版本", timing: { start: 0, duration: 100 } }, { id: "rogue-1" }),
      type: "unknown",
    } as unknown as Element;
    const doc = makeDoc([makeScene("s1", [rogue])]);
    const markups: string[] = [];
    setPaintFrameForTests(async (input) => {
      markups.push(input.markup);
      return fakeBitmap();
    });

    const seen: number[] = [];
    await expect(
      renderToCanvas(
        doc,
        { width: 1920, height: 1080, dpr: 1, fps: 25, resolveFrame: makeResolveFrame(doc) },
        async (t) => {
          seen.push(t);
        },
      ),
    ).resolves.toBeUndefined();

    expect(markups).toHaveLength(3);
    expect(markups[0]).toContain("data-element-type=\"unknown\"");
    expect(markups[0]).toContain("未知元素：unknown");
    expect(seen).toHaveLength(3);
  });

  it("导出尺寸进 canvas，标记里的像素随之缩放", async () => {
    const doc = makeDoc([
      makeScene("s1", [
        createElement(
          "shape",
          { shape: "rect", fill: "#FF0000", transform: { x: 0, y: 0, width: 0.5, height: 0.5, rotation: 0 }, timing: { start: 0, duration: 100 } },
          { id: "sh-1" },
        ),
      ]),
    ]);
    const markups: string[] = [];
    setPaintFrameForTests(async (input) => {
      markups.push(input.markup);
      return fakeBitmap();
    });

    await renderToCanvas(
      doc,
      { width: 960, height: 540, dpr: 2, fps: 25, resolveFrame: makeResolveFrame(doc) },
      async () => undefined,
    );

    // 逻辑尺寸 960 → 0.5 宽的元素占 480px（dpr 只放大位图，不改逻辑坐标）
    expect(markups[0]).toContain("width:480px");
    expect(markups[0]).toContain("width:960px");
    expect(markups[0]).toContain("height:540px");
  });

  it("resolver 返回 null 时画同尺寸空帧：不丢帧，位图尺寸照旧", async () => {
    const doc = makeDoc([
      makeScene("s1", [
        createElement("text", { text: "甲", timing: { start: 0, duration: 100 } }, { id: "t1" }),
      ]),
    ]);
    const base = makeResolveFrame(doc);
    // 只在第 2 帧（t=40）求不出内容
    const resolveFrame: ResolveFrame = (t) => (t === 40 ? null : base(t));

    const inputs: PaintInput[] = [];
    setPaintFrameForTests(async (input) => {
      inputs.push(input);
      return fakeBitmap(input);
    });

    const seen: { t: number; width: number; height: number }[] = [];
    await renderToCanvas(
      doc,
      { width: 640, height: 360, dpr: 2, fps: 25, resolveFrame },
      async (t, bitmap) => {
        seen.push({ t, width: bitmap.width, height: bitmap.height });
      },
    );

    const plan = planFrames({ duration: 100, fps: 25 });
    // 不丢帧：null 那一帧仍回调一次，帧序与时间戳完全对齐 planFrames
    expect(seen.map((frame) => frame.t)).toEqual(plan);
    expect(inputs).toHaveLength(plan.length);
    // 空帧只有一张，且走的是同一个 paintFrame 路径
    expect(inputs.filter((input) => input.markup.includes('data-role="empty-frame"'))).toHaveLength(1);
    expect(inputs[1]?.markup).toContain("width:640px");
    expect(inputs[1]?.markup).toContain("height:360px");
    expect(inputs[1]?.markup).toContain("background-color:#FFFFFF");
    expect(inputs[1]?.markup).not.toContain("data-role=\"scene\"");
    expect(inputs[0]?.markup).toContain('data-role="scene"');
    // 位图尺寸始终 = 逻辑尺寸 · dpr，空帧也不例外
    expect(seen.every((frame) => frame.width === 1280 && frame.height === 720)).toBe(true);
  });

  it("去掉 doc 入参后，同一 resolver 实例服务两个 doc 不串味", async () => {
    const docA = makeDoc([
      makeScene("sa", [createElement("text", { text: "A", timing: { start: 0, duration: 100 } }, { id: "ta" })], "#FF0000"),
    ]);
    const docB = makeDoc([
      makeScene("sb", [createElement("text", { text: "B", timing: { start: 0, duration: 100 } }, { id: "tb" })], "#00FF00"),
    ]);

    // 宿主把"当前文档"放在可变引用里，一个 resolver 实例跑完两份文档
    let bound: Doc = docA;
    const shared = makeResolveFrame(() => bound);

    const markups: string[] = [];
    setPaintFrameForTests(async (input) => {
      markups.push(input.markup);
      return fakeBitmap(input);
    });

    await renderToCanvas(docA, { width: 640, height: 360, dpr: 1, fps: 25, resolveFrame: shared }, async () => undefined);
    const runA = markups.splice(0);

    bound = docB;
    await renderToCanvas(docB, { width: 640, height: 360, dpr: 1, fps: 25, resolveFrame: shared }, async () => undefined);
    const runB = markups.splice(0);

    expect(runA).toHaveLength(3);
    expect(runB).toHaveLength(3);
    expect(runA.every((markup) => markup.includes('data-scene-id="sa"'))).toBe(true);
    expect(runA.every((markup) => !markup.includes("sb") && !markup.includes(">B<"))).toBe(true);
    expect(runB.every((markup) => markup.includes('data-scene-id="sb"'))).toBe(true);
    expect(runB.every((markup) => !markup.includes("sa") && !markup.includes(">A<"))).toBe(true);
    // 场景背景也跟着走，进一步排除"拿错了 scene 对象"
    expect(runA[0]).toContain("background-color:#FF0000");
    expect(runB[0]).toContain("background-color:#00FF00");
  });
});

/**
 * 视频层接线的替身池（T32 阶段 A）。
 *
 * 只替"池"这一层：建树、序列化、plan/apply 的调用口径都是真代码。frameFor 恒返 null
 * —— node 里没有 DOM，真取帧那条路（paintDomSnapshot）在用例里不跑。
 */
interface FakePool {
  readonly pool: VideoPoolLike;
  readonly planCalls: { t: number; layers: readonly VideoLayerInput[]; playing: boolean | undefined }[];
  readonly applied: VideoFramePlan[];
  readonly destroyCount: () => number;
}

function makeFakePool(): FakePool {
  const planCalls: FakePool["planCalls"] = [];
  const applied: VideoFramePlan[] = [];
  let destroyed = 0;
  const pool: VideoPoolLike = {
    plan(t, layers, opts) {
      planCalls.push({ t, layers, playing: opts?.playing });
      return {
        tMs: t,
        layers: layers.map((layer) => ({
          layerId: layer.layerId,
          src: layer.src,
          zIndex: layer.zIndex,
          targetMediaTimeMs: t - layer.layerStartMs,
          assigned: true,
        })),
        overflow: 0,
        playing: opts?.playing ?? false,
      };
    },
    apply(plan) {
      applied.push(plan);
    },
    frameFor() {
      return null;
    },
    counters() {
      return { decoders: 1, created: 1, disposed: 0, seeks: 0, droppedFrames: 0, overflow: 0 };
    },
    destroy() {
      destroyed += 1;
    },
  };
  return { pool, planCalls, applied, destroyCount: () => destroyed };
}

describe("renderToCanvas 视频层接线（T32 阶段 A / CHG-039）", () => {
  it("每帧用同一个 t 调 plan/apply：与 resolveFrame、onFrame 同源，且不额外取整", async () => {
    const doc = mediaDoc();
    const fake = makeFakePool();
    const resolveTs: number[] = [];
    const layersTs: number[] = [];
    const seenT: number[] = [];
    const inputs: PaintInput[] = [];
    const base = makeResolveFrame(doc);
    setPaintFrameForTests(async (input) => {
      inputs.push(input);
      return fakeBitmap(input);
    });

    await renderToCanvas(
      doc,
      {
        width: 640,
        height: 360,
        dpr: 1,
        // 30fps + 100ms → [0, 34, 67]：34/67 不是 1000/30 的整数倍，
        // 任何"再取一次整"或"按帧序号重算"都会把它们改掉
        fps: 30,
        resolveFrame: (t) => {
          resolveTs.push(t);
          return base(t);
        },
        video: {
          createPool: () => fake.pool,
          now: () => 0,
          layersFor: (t, target) => {
            layersTs.push(t);
            expect(target.scene.id).toBe("s1");
            return [
              {
                layerId: "vid-1",
                src: "local/clip.mp4",
                layerStartMs: 0,
                mediaOffsetMs: 0,
                rate: 1,
                zIndex: 0,
              },
            ];
          },
        },
      },
      async (t) => {
        seenT.push(t);
      },
    );

    const plan = planFrames({ duration: 100, fps: 30 });
    expect(plan).toEqual([0, 34, 67]);
    // 三条时间来源逐元素相等：planFrames → resolveFrame / 池的 plan / onFrame
    expect(fake.planCalls.map((call) => call.t)).toEqual(plan);
    expect(resolveTs).toEqual(plan);
    expect(layersTs).toEqual(plan);
    expect(seenT).toEqual(plan);
    // 导出是暂停态：池不得 play 元素
    expect(fake.planCalls.every((call) => call.playing === false)).toBe(true);
    // apply 拿到的就是 plan 返回的那一份（t 不被改写）
    expect(fake.applied.map((framePlan) => framePlan.tMs)).toEqual(plan);
    // 导出树里的 <video> 是占位：preload=none，不去抢解码器
    expect(inputs.every((input) => input.markup.includes('preload="none"'))).toBe(true);
    expect(inputs[0]?.markup).toContain('data-element-type="video"');
    expect(fake.destroyCount()).toBe(1);
  });

  it("未注入 video 接线时不碰池，光栅化入参里也没有 video", async () => {
    const doc = mediaDoc();
    const inputs: PaintInput[] = [];
    setPaintFrameForTests(async (input) => {
      inputs.push(input);
      return fakeBitmap(input);
    });

    await renderToCanvas(
      doc,
      { width: 640, height: 360, dpr: 1, fps: 25, resolveFrame: makeResolveFrame(doc) },
      async () => undefined,
    );

    expect(inputs).toHaveLength(3);
    expect(inputs.every((input) => input.video === undefined)).toBe(true);
    expect(inputs[0]?.markup).toContain('preload="none"');
  });

  it("导完回传计数并 destroy 池；signal 中断也回传（finally）", async () => {
    const doc = mediaDoc();
    const controller = new AbortController();
    const fake = makeFakePool();
    const counters: OffscreenVideoCounters[] = [];
    setPaintFrameForTests(async (input) => fakeBitmap(input));

    let seen = 0;
    await renderToCanvas(
      doc,
      {
        width: 640,
        height: 360,
        dpr: 1,
        fps: 25,
        resolveFrame: makeResolveFrame(doc),
        signal: controller.signal,
        video: {
          createPool: () => fake.pool,
          now: () => 0,
          layersFor: () => [],
          onCounters: (value) => {
            counters.push(value);
          },
        },
      },
      async () => {
        seen += 1;
        if (seen === 2) controller.abort();
      },
    );

    // 第 2 帧后中断：不再 plan，但计数与 destroy 仍然各一次
    expect(fake.planCalls).toHaveLength(2);
    expect(counters).toHaveLength(1);
    expect(counters[0]?.adapter).toEqual({ selfBuilt: 0, missed: 0 });
    expect(counters[0]?.pool.created).toBe(1);
    expect(fake.destroyCount()).toBe(1);
  });

  it("allowSelfBuild 传 false 时账本未命中返回 null 并计 missed（反证 A2 的机制）", async () => {
    const doc = mediaDoc();
    const counters: OffscreenVideoCounters[] = [];
    let captured: VideoPoolDepsLike | null = null;
    let probed = false;
    let probeResult: unknown = "未探测";
    setPaintFrameForTests(async (input) => fakeBitmap(input));

    await renderToCanvas(
      doc,
      {
        width: 640,
        height: 360,
        dpr: 1,
        fps: 25,
        resolveFrame: makeResolveFrame(doc),
        video: {
          createPool: (deps) => {
            captured = deps;
            return makeFakePool().pool;
          },
          now: () => 7,
          layersFor: () => {
            // 接线先于帧循环建好，所以在第一帧就能摸到 deps
            if (!probed && captured !== null) {
              probed = true;
              probeResult = captured.createVideo({ layerId: "vid-1", src: "local/clip.mp4" });
            }
            return [];
          },
          allowSelfBuild: false,
          onCounters: (value) => {
            counters.push(value);
          },
        },
      },
      async () => undefined,
    );

    expect(probed).toBe(true);
    // 未命中账本 + 不许自建 → null（这条路径不碰 document，node 里也能跑）
    expect(probeResult).toBeNull();
    expect(counters[0]?.adapter).toEqual({ selfBuilt: 0, missed: 1 });
  });
});

/**
 * 单帧快照 data URL 的长度守卫（阶段 A 评审 §14.2）。
 *
 * 光栅化那一步在 node 里跑不了，但守卫是纯函数，可以直接盖：实测 data: URL 到 10MB
 * 干净、32MB 以上未测，所以“超了必须显式失败”这一条不能只靠探针。
 */
describe("快照 data URL 长度守卫", () => {
  it("远小于上限不抛（实测干净的 10MB 区间在内）", () => {
    expect(() => assertSnapshotUrlWithinLimit(`${"x".repeat(1024)}`)).not.toThrow();
  });

  it("恰好等于上限不抛（边界含等号）", () => {
    expect(() => assertSnapshotUrlWithinLimit("x".repeat(SNAPSHOT_DATA_URL_MAX_LENGTH))).not.toThrow();
  });

  it("超过上限显式失败，不静默降级", () => {
    expect(() => assertSnapshotUrlWithinLimit("x".repeat(SNAPSHOT_DATA_URL_MAX_LENGTH + 1))).toThrow(
      /超过/,
    );
  });
});

/**
 * 等帧超时必须抛错（CHG-040 · A6.2）。
 *
 * 光栅化那一步在 node 里跑不了，但"等帧"只是异步轮询，可以直接盖：池一直给不出帧时，
 * 导出必须抛错而不是返回 missing——留空位就是交出一帧缺视频的画面，而且是静默的。
 * 结构性缺席（层不在 plan / 被挤掉 / 越下界 / 池没有解码器）仍然走 missing，不抛。
 */
describe("等帧超时必须抛错（CHG-040）", () => {
  const baseLayer = {
    layerId: "vid-1",
    src: "local/clip.mp4",
    zIndex: 0,
    // 越下界那条用例要传 null，所以这里得把联合类型写出来，不能让 1500 把类型收窄成 number
    targetMediaTimeMs: 1500 as number | null,
    assigned: true,
  };
  const planOf = (layer: typeof baseLayer): VideoFramePlan => ({
    tMs: 1500,
    layers: [layer],
    overflow: 0,
    playing: false,
  });
  const poolNeverDraws = (decoders = 1): VideoPoolLike => ({
    plan: () => planOf(baseLayer),
    apply: () => undefined,
    frameFor: () => null,
    counters: () => ({
      decoders,
      created: 1,
      disposed: 0,
      seeks: 0,
      droppedFrames: 0,
      overflow: 0,
    }),
    destroy: () => undefined,
  });

  it("池一直给不出帧 → 超时抛错，不返回 missing（不许留空位）", async () => {
    const started = performance.now();
    await expect(
      resolvePoolFrame({ pool: poolNeverDraws(), plan: planOf(baseLayer) }, "vid-1"),
    ).rejects.toThrow(/等帧超时/);
    // 预算是 1s：掉回 5s 就是"超时留空位"那条老路
    expect(performance.now() - started).toBeLessThan(3000);
  });

  it("层不在本帧 plan 里 → 立刻 missing，不空转也不抛", async () => {
    const result = await resolvePoolFrame(
      { pool: poolNeverDraws(), plan: planOf(baseLayer) },
      "vid-未知",
    );
    expect(result.kind).toBe("missing");
  });

  it("被解码器上限挤掉 → missing", async () => {
    const result = await resolvePoolFrame(
      { pool: poolNeverDraws(), plan: planOf({ ...baseLayer, assigned: false }) },
      "vid-1",
    );
    expect(result.kind).toBe("missing");
  });

  it("媒体时间越下界 → missing（CHG-036 D3 的显式空白）", async () => {
    const result = await resolvePoolFrame(
      { pool: poolNeverDraws(), plan: planOf({ ...baseLayer, targetMediaTimeMs: null }) },
      "vid-1",
    );
    expect(result.kind).toBe("missing");
  });

  it("池没有解码器（allowSelfBuild=false 且无登记）→ missing", async () => {
    const result = await resolvePoolFrame(
      { pool: poolNeverDraws(0), plan: planOf(baseLayer) },
      "vid-1",
    );
    expect(result.kind).toBe("missing");
  });
});
