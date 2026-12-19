/**
 * 导出合成用例（T32 §13.5：B1′ / B5 / B11，另有 B4 / B10；§15.3：容器时长）。
 *
 * node 环境跑全流程：光栅化那一步用 `setPaintFrameForTests` 替掉，编码器 / 封装器 /
 * 编码帧三个工厂注入替身——所以"帧序、时间戳、close 次数、丢帧、取消"这些结论
 * 全部落在真实代码路径上，只有"浏览器 API 那层"是替身。
 *
 * B1′ 的素材必须是 3001ms：`planFrames` 给 91 帧，自算 `Math.round(3001 / 1000 * 30)`
 * 给 90，差 1 才抓得住"导出自己重算帧数"这类回归；整 3000ms 两者都是 90，判据失效。
 */
import { afterEach, describe, expect, it } from "vitest";
import { ArrayBufferTarget, Muxer } from "webm-muxer";
import { locateFrame, resolveScene } from "@repo/engine";
import { createElement } from "@repo/element-spec";
import { SCHEMA_VERSION } from "@repo/schema";
import type { Doc, Scene } from "@repo/schema";
import { planFrames, totalDuration } from "../frames";
import { setPaintFrameForTests } from "../renderToCanvas";
import type { OffscreenVideoOptions, PaintInput, ResolveFrame } from "../renderToCanvas";
import { ExportCancelledError, createWebmMuxer, exportVideo, writeWebmDuration } from "./exporter";
import type {
  ExportEncoder,
  ExportEncoderFactory,
  ExportMuxerFactory,
  ExportResult,
  ExportVideoFrameFactory,
  ExportVideoFrameInit,
} from "./exporter";
import type { ExportProgress, SchedulerDeps } from "./scheduler";

const DURATION_MS = 3001;
const FPS = 30;

function makeScene(id: string, duration: number): Scene {
  return {
    id,
    name: `场景 ${id}`,
    duration,
    background: "#FFFFFF",
    elements: [
      createElement("text", { text: "甲", timing: { start: 0, duration } }, { id: "t1" }),
    ],
    audio: [],
    animations: [],
  };
}

function makeDoc(duration = DURATION_MS): Doc {
  return {
    version: SCHEMA_VERSION,
    id: "doc-export",
    title: "导出用例",
    canvas: { width: 1920, height: 1080, background: "#FFFFFF", fps: FPS },
    scenes: [makeScene("s1", duration)],
  };
}

function makeResolveFrame(doc: Doc): ResolveFrame {
  return (t) => {
    const frame = locateFrame(doc, t);
    if (frame === null) return null;
    const scene = doc.scenes[frame.sceneIndex];
    if (scene === undefined) return null;
    return { scene, snapshot: resolveScene(scene, frame.localT) };
  };
}

interface RunOptions {
  /** 第 N 次 encode（从 0 数）返回 false，模拟编码器拒收 */
  readonly rejectAt?: number;
  /** 编码器已收下 N 帧之后，shouldCancel 开始返回 true */
  readonly cancelAfter?: number;
  /** 替身编码器每收一帧后报告的排队长度（背压）；0 = 不排队 */
  readonly queueSize?: number;
  readonly video?: OffscreenVideoOptions;
  readonly signal?: AbortSignal;
}

interface RunRecord {
  readonly result: ExportResult | null;
  readonly error: unknown;
  readonly frameInits: ExportVideoFrameInit[];
  readonly keyFrames: boolean[];
  /** 封装器收到的时间轴总长（§15.3：回写容器时长要靠它） */
  readonly muxerDurationMs: number | null;
  readonly encodedCount: number;
  readonly encodeCalls: number;
  readonly chunkCount: number;
  readonly bitmapCloses: number;
  readonly frameCloses: number;
  readonly encoderClosed: number;
  readonly flushed: number;
  readonly finalized: number;
  readonly progresses: ExportProgress[];
  readonly paintInputs: PaintInput[];
}

async function runExport(doc: Doc, options: RunOptions = {}): Promise<RunRecord> {
  const frameInits: ExportVideoFrameInit[] = [];
  const keyFrames: boolean[] = [];
  const progresses: ExportProgress[] = [];
  const paintInputs: PaintInput[] = [];
  let encodeCalls = 0;
  let encodedCount = 0;
  let chunkCount = 0;
  let bitmapCloses = 0;
  let frameCloses = 0;
  let encoderClosed = 0;
  let flushed = 0;
  let finalized = 0;
  let muxerDurationMs: number | null = null;
  let queue = options.queueSize ?? 0;
  let output: ((chunk: EncodedVideoChunk, meta?: EncodedVideoChunkMetadata) => void) | null = null;

  setPaintFrameForTests(async (input) => {
    paintInputs.push(input);
    return {
      width: input.width * input.dpr,
      height: input.height * input.dpr,
      close: () => {
        bitmapCloses += 1;
      },
    } as unknown as ImageBitmap;
  });

  const createVideoFrame: ExportVideoFrameFactory = (_source, init) => {
    frameInits.push(init);
    return {
      close: () => {
        frameCloses += 1;
      },
    } as unknown as VideoFrame;
  };

  const createEncoder: ExportEncoderFactory = (init) => {
    output = init.output;
    const encoder: ExportEncoder = {
      encode(_frame, encodeOptions) {
        encodeCalls += 1;
        if (options.rejectAt !== undefined && encodeCalls - 1 === options.rejectAt) return false;
        encodedCount += 1;
        keyFrames.push(encodeOptions.keyFrame);
        // 收下之后队列又堆起来：模拟"编码器消化不过来"
        queue = options.queueSize ?? 0;
        return true;
      },
      get queueSize(): number {
        // 每次读都消化一个：模拟编码器异步消化队列。
        // 不用定时器，是为了让"等了几次"这个计数在用例里完全确定。
        const value = queue;
        queue = Math.max(0, queue - 1);
        return value;
      },
      flush(): Promise<void> {
        flushed += 1;
        // 真实编码器在 flush 前后都会吐 chunk；这里吐一个假 chunk 验"原样进封装器"
        output?.({ timestamp: 0 } as unknown as EncodedVideoChunk, undefined);
        return Promise.resolve();
      },
      close(): void {
        encoderClosed += 1;
      },
    };
    return encoder;
  };

  const createMuxer: ExportMuxerFactory = (init) => {
    muxerDurationMs = init.durationMs;
    return {
      addVideoChunk() {
        chunkCount += 1;
      },
      finalize() {
        finalized += 1;
      },
      toArrayBuffer() {
        return new ArrayBuffer(16);
      },
    };
  };

  const scheduler: SchedulerDeps = {
    now: () => 0,
    onProgress: (progress) => {
      progresses.push(progress);
    },
    shouldCancel: () => options.cancelAfter !== undefined && encodedCount >= options.cancelAfter,
  };

  let result: ExportResult | null = null;
  let error: unknown = null;
  try {
    result = await exportVideo(doc, {
      fps: FPS,
      width: 640,
      height: 360,
      bitrate: 8_000_000,
      resolveFrame: makeResolveFrame(doc),
      scheduler,
      createEncoder,
      createMuxer,
      createVideoFrame,
      ...(options.video === undefined ? {} : { video: options.video }),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
  } catch (caught) {
    error = caught;
  }

  return {
    result,
    error,
    frameInits,
    keyFrames,
    muxerDurationMs,
    encodedCount,
    encodeCalls,
    chunkCount,
    bitmapCloses,
    frameCloses,
    encoderClosed,
    flushed,
    finalized,
    progresses,
    paintInputs,
  };
}

const lastProgress = (run: RunRecord): ExportProgress | undefined =>
  run.progresses[run.progresses.length - 1];

afterEach(() => {
  setPaintFrameForTests(null);
});

describe("exportVideo 帧序与时间戳", () => {
  it("B1′：framesTotal === planFrames({duration, fps}).length，且真实编码帧数与之一致", async () => {
    const doc = makeDoc();
    const expected = planFrames({ duration: DURATION_MS, fps: FPS });
    // 3001ms 不能被 30fps 整除：planFrames 给 91，自算 round 给 90，差 1 才抓得住 M2
    expect(expected).toHaveLength(91);
    expect(Math.round((DURATION_MS / 1000) * FPS)).toBe(90);
    expect(expected.length).not.toBe(Math.round((DURATION_MS / 1000) * FPS));

    const run = await runExport(doc);

    expect(run.error).toBeNull();
    expect(run.result?.framesTotal).toBe(expected.length);
    expect(run.result?.framesEncoded).toBe(expected.length);
    expect(run.encodedCount).toBe(expected.length);
    expect(run.result?.progress.phase).toBe("done");
  });

  it("B5：时间戳 === planFrames[i] * 1000（微秒），不是帧序号 × 1e6 / fps", async () => {
    const doc = makeDoc();
    const expected = planFrames({ duration: DURATION_MS, fps: FPS });
    const run = await runExport(doc);

    expect(run.frameInits.map((init) => init.timestamp)).toEqual(expected.map((t) => t * 1000));
    // 反证口径：按帧序号算会与 planFrames 的向上取整错开，这条断言才不是恒真
    expect(expected.map((_, index) => Math.round((index * 1e6) / FPS))).not.toEqual(
      expected.map((t) => t * 1000),
    );
  });

  it("帧时长把时间轴铺满到 totalDuration，相邻帧首尾相接", async () => {
    const doc = makeDoc();
    const expected = planFrames({ duration: DURATION_MS, fps: FPS });
    const run = await runExport(doc);

    const ends = run.frameInits.map((init, index) => (expected[index] ?? 0) * 1000 + init.duration);
    expect(ends[ends.length - 1]).toBe(totalDuration(doc) * 1000);
    run.frameInits.slice(1).forEach((_init, index) => {
      expect((expected[index + 1] ?? 0) * 1000).toBe(ends[index]);
    });
  });

  it("关键帧每 fps*2 帧一次，且第 0 帧必为关键帧", async () => {
    const doc = makeDoc();
    const run = await runExport(doc);
    const total = planFrames({ duration: DURATION_MS, fps: FPS }).length;
    const keyFrameIndexes = run.keyFrames
      .map((isKey, index) => (isKey ? index : -1))
      .filter((index) => index >= 0);
    // 91 帧、间隔 60 → 只有第 0 帧与第 60 帧是关键帧
    expect(total).toBe(91);
    expect(keyFrameIndexes).toEqual([0, 60]);
  });

  it("导出档固定 dpr = 1（§10 偏离 3）", async () => {
    const run = await runExport(makeDoc());
    expect(run.paintInputs.every((input) => input.dpr === 1)).toBe(true);
    expect(run.paintInputs[0]).toMatchObject({ width: 640, height: 360, dpr: 1 });
  });
});

describe("exportVideo 位图与资源", () => {
  it("B11：每帧 bitmap.close() 恰好一次，次数 === 帧数", async () => {
    const doc = makeDoc();
    const expected = planFrames({ duration: DURATION_MS, fps: FPS });
    const run = await runExport(doc);

    expect(run.bitmapCloses).toBe(expected.length);
    expect(run.result?.counters.bitmapsClosed).toBe(expected.length);
    // 包出来的编码帧也要关，否则是另一处泄漏
    expect(run.frameCloses).toBe(expected.length);
  });

  it("编码器吐出的 chunk 原样进封装器，finalize 之后才拿 buffer", async () => {
    const run = await runExport(makeDoc());
    expect(run.flushed).toBe(1);
    expect(run.finalized).toBe(1);
    expect(run.chunkCount).toBe(1);
    expect(run.result?.mimeType).toBe("video/webm");
    expect(run.result?.encoder).toBe("webcodecs");
    expect(run.result?.blob.type).toBe("video/webm");
  });

  it("无论成功、失败还是取消，编码器都被 close 一次", async () => {
    expect((await runExport(makeDoc())).encoderClosed).toBe(1);
    expect((await runExport(makeDoc(), { rejectAt: 2 })).encoderClosed).toBe(1);
    expect((await runExport(makeDoc(), { cancelAfter: 2 })).encoderClosed).toBe(1);
  });
});

describe("exportVideo 失败与取消不许静默", () => {
  it("B4：编码器拒收一帧 → 计入丢帧、phase 转 failed、不产出文件", async () => {
    const run = await runExport(makeDoc(), { rejectAt: 2 });

    expect(run.error).toBeInstanceOf(Error);
    expect(String(run.error)).toContain("拒收");
    expect(lastProgress(run)?.framesDropped).toBe(1);
    expect(lastProgress(run)?.phase).toBe("failed");
    expect(run.result).toBeNull();
    // 残缺文件不许 finalize
    expect(run.finalized).toBe(0);
    // 被拒收那一帧的位图仍然要关
    expect(run.bitmapCloses).toBe(3);
  });

  it("B10：shouldCancel 命中后不再喂编码器，phase === cancelled", async () => {
    const run = await runExport(makeDoc(), { cancelAfter: 2 });

    expect(run.error).toBeInstanceOf(ExportCancelledError);
    expect(run.encodedCount).toBe(2);
    expect(run.encodeCalls).toBe(2);
    expect(lastProgress(run)?.phase).toBe("cancelled");
    expect(run.finalized).toBe(0);
    // 被取消那一帧的位图也要关（所有权已经交到导出侧）
    expect(run.bitmapCloses).toBe(3);
  });

  it("入参 signal 已中断 → 一帧都不导，转 cancelled", async () => {
    const controller = new AbortController();
    controller.abort();
    const run = await runExport(makeDoc(), { signal: controller.signal });

    expect(run.error).toBeInstanceOf(ExportCancelledError);
    expect(run.encodeCalls).toBe(0);
    expect(run.bitmapCloses).toBe(0);
    expect(run.finalized).toBe(0);
    expect(lastProgress(run)?.phase).toBe("cancelled");
  });

  it("背压：编码器排队超限时等待，且不丢帧", async () => {
    // 短素材：3 帧，每帧等一次背压，避免把用例拖成秒级
    const doc = makeDoc(100);
    const expected = planFrames({ duration: 100, fps: FPS });
    const run = await runExport(doc, { queueSize: 8 });

    expect(run.error).toBeNull();
    expect(run.encodedCount).toBe(expected.length);
    expect(run.result?.counters.backpressureWaits).toBe(expected.length);
    expect(run.result?.counters.encodeFailures).toBe(0);
  });
});

describe("exportVideo 视频层计数", () => {
  it("宿主的视频计数进 counters，且宿主自己的 onCounters 仍然被调用", async () => {
    const doc = makeDoc(100);
    const seen: { selfBuilt: number; missed: number }[] = [];
    const video: OffscreenVideoOptions = {
      createPool: () => ({
        plan: (tMs, layers) => ({
          tMs,
          layers: layers.map((layer) => ({
            layerId: layer.layerId,
            src: layer.src,
            zIndex: layer.zIndex,
            targetMediaTimeMs: tMs - layer.layerStartMs,
            assigned: true,
          })),
          overflow: 0,
          playing: false,
        }),
        apply: () => undefined,
        frameFor: () => null,
        counters: () => ({
          decoders: 1,
          created: 1,
          disposed: 0,
          seeks: 0,
          droppedFrames: 0,
          overflow: 0,
        }),
        destroy: () => undefined,
      }),
      now: () => 0,
      layersFor: () => [
        {
          layerId: "vid-1",
          src: "local/clip.mp4",
          layerStartMs: 0,
          mediaOffsetMs: 0,
          rate: 1,
          zIndex: 0,
        },
      ],
      onCounters: (counters) => {
        seen.push({ selfBuilt: counters.adapter.selfBuilt, missed: counters.adapter.missed });
      },
    };

    const run = await runExport(doc, { video });

    expect(run.error).toBeNull();
    expect(seen).toHaveLength(1);
    expect(run.result?.counters.selfBuilt).toBe(seen[0]?.selfBuilt);
    expect(run.result?.counters.missed).toBe(seen[0]?.missed);
  });

  it("没有视频接线时计数为 0，不报错", async () => {
    const run = await runExport(makeDoc(100));
    expect(run.result?.counters).toMatchObject({
      selfBuilt: 0,
      missed: 0,
      encodeFailures: 0,
    });
  });
});

describe("exportVideo 给封装器的时长", () => {
  it("§15.3：封装器拿到的是 totalDuration，不是最后一帧的时间戳", async () => {
    const doc = makeDoc();
    const run = await runExport(doc);

    // 容器时长靠这个值回写：给成 frames[last] 就正好复现 -33ms 那个缺陷
    expect(run.muxerDurationMs).toBe(totalDuration(doc));
    expect(run.muxerDurationMs).not.toBe(planFrames({ duration: totalDuration(doc), fps: FPS }).at(-1));
  });
});

/** 按 webm-muxer 的写法摆 Duration 元素：44 89 88 + float64 大端 */
function makeContainer(values: readonly number[], totalBytes: number): ArrayBuffer {
  const buffer = new ArrayBuffer(totalBytes);
  const view = new DataView(buffer);
  let offset = 0;
  for (const value of values) {
    view.setUint8(offset, 0x44);
    view.setUint8(offset + 1, 0x89);
    view.setUint8(offset + 2, 0x88);
    view.setFloat64(offset + 3, value, false);
    offset += 11;
  }
  return buffer;
}

/** 独立实现的一份扫描：只认元素头，用来交叉验 writeWebmDuration 找的地方对不对 */
function findDurationElement(buffer: ArrayBuffer): number | null {
  const bytes = new Uint8Array(buffer);
  for (let offset = 0; offset + 11 <= bytes.length; offset += 1) {
    if (bytes[offset] === 0x44 && bytes[offset + 1] === 0x89 && bytes[offset + 2] === 0x88) {
      return offset;
    }
  }
  return null;
}

describe("writeWebmDuration 容器时长回写（§15.3）", () => {
  it("唯一命中：只改那 8 个字节，字节数与其余内容一个不动", () => {
    const buffer = makeContainer([9967], 64);
    const before = new Uint8Array(buffer.slice(0));

    writeWebmDuration(buffer, 9967, 10000);

    const after = new Uint8Array(buffer);
    expect(buffer.byteLength).toBe(before.byteLength);
    expect(new DataView(buffer).getFloat64(3, false)).toBe(10000);
    // 元素头与尾部噪声都得保持原样：改错了地方就是损坏文件
    expect([...after.slice(0, 3)]).toEqual([0x44, 0x89, 0x88]);
    expect([...after.slice(11)]).toEqual([...before.slice(11)]);
  });

  it("现值不等于我们复刻算出的那个 → 抛错（容器不是我们以为的形状）", () => {
    const buffer = makeContainer([9967], 64);
    const before = new Uint8Array(buffer.slice(0));

    expect(() => writeWebmDuration(buffer, 12345, 10000)).toThrowError(/命中 0 处/);
    expect([...new Uint8Array(buffer)]).toEqual([...before]);
  });

  it("同值命中两处 → 抛错，不赌哪一处是 Duration", () => {
    const buffer = makeContainer([9967, 9967], 64);

    expect(() => writeWebmDuration(buffer, 9967, 10000)).toThrowError(/命中 2 处/);
    expect(new DataView(buffer).getFloat64(3, false)).toBe(9967);
    expect(new DataView(buffer).getFloat64(14, false)).toBe(9967);
  });

  it("产物小得装不下一个元素 → 直接抛错，而不是返回一个没改过的产物", () => {
    expect(() => writeWebmDuration(new ArrayBuffer(8), 0, 1000)).toThrowError(/装不下/);
  });

  it("拿真 webm-muxer 的产物验字节形状（不是只验我们自己拼的字节）", () => {
    // 库自己写一遍：addVideoChunkRaw 不收 duration，但 Duration = max(floor(ts/1e3))。
    // 这条守的是"字节形状与单位"这个假设——库改了写法，这里先红，不该让回写去兼顶。
    const target = new ArrayBufferTarget();
    const muxer = new Muxer({
      target,
      type: "webm",
      video: { codec: "V_VP8", width: 64, height: 64, frameRate: 30 },
    });
    const payload = new Uint8Array([0x9e, 0x01, 0x2a, 0x04]);
    muxer.addVideoChunkRaw(payload, "key", 0);
    muxer.addVideoChunkRaw(payload, "delta", 9967 * 1000);
    muxer.finalize();

    const buffer = target.buffer;
    const offset = findDurationElement(buffer);
    expect(offset).not.toBeNull();
    if (offset === null) return;
    const view = new DataView(buffer);
    expect(view.getFloat64(offset + 3, false)).toBe(9967);

    const byteLength = buffer.byteLength;
    writeWebmDuration(buffer, 9967, 10000);

    // 只改值不改长：父元素的 size 仍然成立，文件不会变成解不开
    expect(buffer.byteLength).toBe(byteLength);
    expect(view.getFloat64(offset + 3, false)).toBe(10000);
  });

  it("真封装适配器：buffer 交出去之前已经回写过（不只在纯函数层成立）", () => {
    // node 里没有 WebCodecs，而库只按 `chunk instanceof EncodedVideoChunk` 认对象，
    // 再读 type / timestamp / byteLength / copyTo：给一个恰好满足这四样的替身，
    // 就能把 createWebmMuxer 整条驱动起来——否则"接线接上了"这件事根本没测。
    const scope = globalThis as { EncodedVideoChunk?: unknown };
    const previous = scope.EncodedVideoChunk;
    class ChunkStub {
      readonly byteLength = 4;
      private readonly data = new Uint8Array([0x9e, 0x01, 0x2a, 0x04]);
      constructor(
        readonly type: "key" | "delta",
        readonly timestamp: number,
      ) {}
      copyTo(destination: Uint8Array): void {
        destination.set(this.data);
      }
    }
    scope.EncodedVideoChunk = ChunkStub;
    try {
      const adapter = createWebmMuxer({
        codec: "V_VP8",
        width: 64,
        height: 64,
        frameRate: 30,
        durationMs: 3001,
      });
      adapter.addVideoChunk(new ChunkStub("key", 0) as unknown as EncodedVideoChunk, undefined);
      adapter.addVideoChunk(
        new ChunkStub("delta", 2967 * 1000) as unknown as EncodedVideoChunk,
        undefined,
      );
      adapter.finalize();

      const buffer = adapter.toArrayBuffer();
      const offset = findDurationElement(buffer);
      expect(offset).not.toBeNull();
      if (offset === null) return;
      // 库自己只会写 2967（最后一帧的时间戳）；适配器里 tracker 算出的也是它，
      // 所以 tracker 一旦算错（比如换成了 /1e6）这里就不是 3001 而是直接抛错
      expect(new DataView(buffer).getFloat64(offset + 3, false)).toBe(3001);
    } finally {
      scope.EncodedVideoChunk = previous;
    }
  });

  it("带音轨时按两条轨的最大时间戳算（T46 真机报错回归）", () => {
    // `T46` 第一次真机导出就红在这里：库算的是 max(视频, 音频)=4800，
    // 适配器只盯视频（0），于是 `writeWebmDuration` 拿着 0 去找 Duration，命中 0 处直接抛错。
    const scope = globalThis as { EncodedVideoChunk?: unknown; EncodedAudioChunk?: unknown };
    const previousVideo = scope.EncodedVideoChunk;
    const previousAudio = scope.EncodedAudioChunk;
    class ChunkStub {
      readonly byteLength = 4;
      private readonly data = new Uint8Array([0x9e, 0x01, 0x2a, 0x04]);
      constructor(
        readonly type: "key" | "delta",
        readonly timestamp: number,
      ) {}
      copyTo(destination: Uint8Array): void {
        destination.set(this.data);
      }
    }
    scope.EncodedVideoChunk = ChunkStub;
    scope.EncodedAudioChunk = ChunkStub;
    try {
      const adapter = createWebmMuxer({
        codec: "V_VP8",
        width: 64,
        height: 64,
        frameRate: 30,
        durationMs: 5000,
        audio: { codec: "A_OPUS", sampleRate: 48_000, numberOfChannels: 2 },
      });
      adapter.addVideoChunk(new ChunkStub("key", 0) as unknown as EncodedVideoChunk, undefined);
      // 库要求每条轨的第一块时间戳是 0；这里第二块拉到 4800ms，才是"音频比视频晚收尾"的现场
      adapter.addAudioChunk?.(new ChunkStub("key", 0) as unknown as EncodedAudioChunk, {
        decoderConfig: {
          codec: "A_OPUS",
          numberOfChannels: 2,
          sampleRate: 48_000,
        },
      });
      adapter.addAudioChunk?.(new ChunkStub("key", 4800 * 1000) as unknown as EncodedAudioChunk, {
        decoderConfig: {
          codec: "A_OPUS",
          numberOfChannels: 2,
          sampleRate: 48_000,
        },
      });
      adapter.finalize();

      const buffer = adapter.toArrayBuffer();
      const offset = findDurationElement(buffer);
      expect(offset).not.toBeNull();
      if (offset === null) return;
      // 库写 4800，回写后是作品总长 5000：能走到这里就说明 tracker 认了音频那条轨
      expect(new DataView(buffer).getFloat64(offset + 3, false)).toBe(5000);
    } finally {
      scope.EncodedVideoChunk = previousVideo;
      scope.EncodedAudioChunk = previousAudio;
    }
  });
});
