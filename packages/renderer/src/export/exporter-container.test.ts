/**
 * `exportVideo` 的容器布线（`T60 = P-05`）。
 *
 * 只测"决策 → 接线"这一层，不重复 `exporter.test.ts` 已经压过的帧序/背压/取消：
 * 探测结果决定的东西有四样，样样都要落地——**封装器是谁、封装器 init 里报什么容器、
 * 视频编码配置带不带 `avc`、结果里的 mimeType/container 是什么**。
 * 少任何一样都会出现"说好 MP4、产物是 WebM"这种自相矛盾的输出。
 */
import { afterEach, describe, expect, it } from "vitest";
import { locateFrame, resolveScene } from "@repo/engine";
import { createElement } from "@repo/element-spec";
import { SCHEMA_VERSION } from "@repo/schema";
import type { Doc, Scene } from "@repo/schema";
import { setPaintFrameForTests } from "../renderToCanvas";
import type { OffscreenVideoOptions, ResolveFrame } from "../renderToCanvas";
import { exportVideo } from "./exporter";
import type {
  ExportEncoder,
  ExportEncoderConfig,
  ExportEncoderFactory,
  ExportMuxerFactory,
  ExportMuxerInit,
  ExportResult,
} from "./exporter";
import type { ExportFormatSupport } from "./formats";
import type { SchedulerDeps } from "./scheduler";

const FPS = 30;
const DURATION = 1000;

function makeDoc(): Doc {
  const scene: Scene = {
    id: "s1",
    name: "场景",
    duration: DURATION,
    background: "#FFFFFF",
    elements: [createElement("text", { text: "甲", timing: { start: 0, duration: DURATION } }, { id: "t1" })],
    audio: [],
    animations: [],
  };
  return {
    version: SCHEMA_VERSION,
    id: "doc-mp4",
    title: "MP4 布线",
    canvas: { width: 1920, height: 1080, background: "#FFFFFF", fps: FPS },
    scenes: [scene],
  };
}

const resolveFrame: ResolveFrame = (t) => {
  const doc = makeDoc();
  const frame = locateFrame(doc, t);
  if (frame === null) return null;
  const scene = doc.scenes[frame.sceneIndex];
  if (scene === undefined) return null;
  return { scene, snapshot: resolveScene(scene, frame.localT) };
};

interface Captured {
  readonly muxerInit: ExportMuxerInit[];
  readonly encoderConfig: ExportEncoderConfig[];
  readonly probeInputs: Record<string, unknown>[];
  result: ExportResult | null;
}

async function run(
  support: ExportFormatSupport,
  options: { readonly format?: "auto" | "mp4" | "webm" } = {},
): Promise<Captured> {
  const captured: Captured = {
    muxerInit: [],
    encoderConfig: [],
    probeInputs: [],
    result: null,
  };

  setPaintFrameForTests(async (input) => ({
    width: input.width,
    height: input.height,
    close: () => undefined,
  }) as unknown as ImageBitmap);

  const createEncoder: ExportEncoderFactory = (init) => {
    captured.encoderConfig.push(init.config);
    const encoder: ExportEncoder = {
      encode(_frame, encodeOptions) {
        init.output(
          { timestamp: 0, duration: 33_333 } as unknown as EncodedVideoChunk,
          encodeOptions.keyFrame
            ? undefined
            : ({ decoderConfig: { codec: "avc1.42E01E" } } as unknown as EncodedVideoChunkMetadata),
        );
        return true;
      },
      queueSize: 0,
      flush: async () => undefined,
      close: () => undefined,
    };
    return encoder;
  };

  const createMuxer: ExportMuxerFactory = (init) => {
    captured.muxerInit.push(init);
    return {
      addVideoChunk: () => undefined,
      finalize: () => undefined,
      toArrayBuffer: () => new ArrayBuffer(16),
    };
  };

  const scheduler: SchedulerDeps = {
    now: () => 0,
    onProgress: () => undefined,
    shouldCancel: () => false,
  };

  captured.result = await exportVideo(makeDoc(), {
    fps: FPS,
    width: 640,
    height: 360,
    bitrate: 8_000_000,
    resolveFrame,
    scheduler,
    createEncoder,
    createMuxer,
    // node 里没有 VideoFrame：包成空壳，时间戳/时长仍走真实代码路径
    createVideoFrame: () => ({ close: () => undefined }) as unknown as VideoFrame,
    ...(options.format === undefined ? {} : { format: options.format }),
    probeFormat: (input) => {
      captured.probeInputs.push({ ...input });
      return Promise.resolve(support);
    },
  });
  return captured;
}

const H264_OK: ExportFormatSupport = { codec: "avc1.42E01E", aac: true };

afterEach(() => {
  setPaintFrameForTests(null);
});

describe("exportVideo 容器布线", () => {
  it("探测到 H.264+AAC → MP4：封装器拿到 AVC，编码器拿到 avc1.* + avc:{format:'avc'}，结果 mime 是 video/mp4", async () => {
    const captured = await run(H264_OK);

    const init = captured.muxerInit[0];
    expect(init?.container).toBe("mp4");
    expect(init?.codec).toBe("AVC");

    const config = captured.encoderConfig[0];
    expect(config?.codec).toBe("avc1.42E01E");
    // 少了它 Chrome 会吐带起始码的 annexb 裸流，MP4 里装不下
    expect(config?.avc).toEqual({ format: "avc" });

    expect(captured.result?.container).toBe("mp4");
    expect(captured.result?.mimeType).toBe("video/mp4");
    expect(captured.result?.videoCodec).toBe("avc1.42E01E");
    expect(captured.result?.formatReason).toBeNull();
  });

  it("探测到没有 H.264 → 降级 WebM：vp8、无 avc 键、mime video/webm，且原因必须带出来", async () => {
    const captured = await run({ codec: null, aac: true });

    expect(captured.muxerInit[0]?.container).toBe("webm");
    expect(captured.muxerInit[0]?.codec).toBe("V_VP8");
    const config = captured.encoderConfig[0];
    expect(config?.codec).toBe("vp8");
    expect(config?.avc).toBeUndefined();
    expect(captured.result?.container).toBe("webm");
    expect(captured.result?.mimeType).toBe("video/webm");
    expect(captured.result?.formatReason).toContain("avc1");
  });

  it("探测问的是**这次导出的尺寸**（options.width/height），不是写死的数", async () => {
    // 判据改过一次：原先写 1920×1080，那是 doc.canvas 的尺寸；导出可以降档（720p），
    // 探测必须问"这次真正要编的尺寸"，否则 720p 导出会拿 1080p 的支持结论去配编码器。
    const captured = await run(H264_OK);
    expect(captured.probeInputs[0]).toMatchObject({
      width: 640,
      height: 360,
      framerate: 30,
      sampleRate: 48_000,
      numberOfChannels: 2,
    });
  });

  it("强指 webm 时一次探测都不做，直接 vp8（诊断与 e2e 要能钉死容器）", async () => {
    const captured = await run(H264_OK, { format: "webm" });
    expect(captured.probeInputs).toHaveLength(0);
    expect(captured.result?.container).toBe("webm");
    expect(captured.result?.formatReason).toBe("已指定 WebM 容器");
  });

  it("强指 mp4 时不做支持性否决：探测说没有 H.264 也照配 avc1（让编码器自己报错）", async () => {
    const captured = await run({ codec: null, aac: false }, { format: "mp4" });
    expect(captured.result?.container).toBe("mp4");
    expect(captured.encoderConfig[0]?.codec).toBe("avc1.42E01E");
    expect(captured.result?.formatReason).toBeNull();
  });
});
