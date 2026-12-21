/**
 * 导出容器选择（`T60 = P-05`）。
 *
 * ## 为什么是"探测后降级"，不是"一律 MP4"
 * MP4 里能放的是 H.264（`avc1`）+ AAC。**不是每个浏览器都给得起**：开源 Chromium
 * 构建（e2e 用的那个）没有专有编解码器，`avc1.42E01E` 直接 `supported:false`；
 * Safari 16.4 之前连 `VideoEncoder` 都没有。所以"能不能出 MP4"只能问运行时，
 * 不能写在代码里。
 *
 * 口径（用户已拍板）：**探测失败就降级 WebM，并在界面明说**。不静默降级、不假装
 * 出了 MP4——产物是什么、为什么不是 MP4，两者都要能看见。
 *
 * ## 为什么音频也要探测
 * `mp4a.40.2`（AAC）在某些构建上根本编不出来。这里**不采用**"出无音轨 MP4"这条退路：
 * 一份静音的片子，用户拿到手往往到发布后才发现，比"格式不是 MP4"糟得多。
 * 要么 MP4 有声，要么 WebM 有声。
 *
 * ## 可注入
 * `VideoEncoder.isConfigSupported` / `AudioEncoder.isConfigSupported` 从外面传，
 * 所以 node 里能用替身把三分支（全支持 / 缺 H.264 / 缺 AAC）都跑一遍。
 */

/** 导出容器。`mp4` = H.264 + AAC；`webm` = VP8 + Opus */
export type ExportContainer = "mp4" | "webm";

/**
 * H.264 编码串候选，从"最保守"往"最高画质"排：
 * - `42E01E` baseline 3.0（兼容性最好，1080p 也够）
 * - `4D401F` main 3.1
 * - `640028` high 4.0
 * 第一个 `supported:true` 的胜出；三个都不行就是没有 H.264。
 */
export const H264_CODEC_CANDIDATES = ["avc1.42E01E", "avc1.4D401F", "avc1.640028"] as const;
/** MP4 的音轨编码（AAC-LC） */
export const AAC_CODEC = "mp4a.40.2";
/** AAC 默认码率：128k 双声道，与 Opus 侧的 `AUDIO_BITRATE` 同量级 */
export const AAC_BITRATE = 128_000;

export interface ExportFormatSupport {
  /** 可用的 H.264 编码串；`null` = 这个环境编不了 H.264 */
  readonly codec: string | null;
  /** AAC 音频能不能编 */
  readonly aac: boolean;
}

export interface ExportFormatChoice {
  readonly container: ExportContainer;
  /** MP4 时为选中的 `avc1.*`；WebM 时 `null` */
  readonly codec: string | null;
  /** 为什么是这个容器。降级时必须能直接显示给用户（`null` = 一次就成，无需解释） */
  readonly reason: string | null;
}

/** 宿主可以强指容器（诊断/测试用）；`auto` 或省略 = 探测 */
export type ExportFormatRequest = "auto" | ExportContainer;

/**
 * 纯决策函数：支持矩阵 → 容器。测试直接打这张表，不经过任何浏览器 API。
 *
 * 强指 `mp4` 时不做支持性否决（宿主自己负责），但仍要求给出编码串：
 * 探测没给出就用候选表第一个——让编码器自己报"不支持"，比在这里替它猜要好。
 */
export function chooseContainer(
  support: ExportFormatSupport,
  request: ExportFormatRequest = "auto",
): ExportFormatChoice {
  if (request === "webm") {
    return { container: "webm", codec: null, reason: "已指定 WebM 容器" };
  }
  if (request === "mp4") {
    return { container: "mp4", codec: support.codec ?? H264_CODEC_CANDIDATES[0], reason: null };
  }
  if (support.codec === null) {
    return {
      container: "webm",
      codec: null,
      reason: "这个浏览器编不了 H.264（avc1），已改用 WebM（VP8）",
    };
  }
  if (!support.aac) {
    return {
      container: "webm",
      codec: null,
      reason: "这个浏览器编不了 AAC 音频（mp4a.40.2），已改用 WebM（VP8 + Opus）",
    };
  }
  return { container: "mp4", codec: support.codec, reason: null };
}

/** `isConfigSupported` 的最小表面（浏览器给的是 `{ supported, config }`，这里只读 supported） */
export interface ConfigSupportProbe {
  isConfigSupported(config: Record<string, unknown>): Promise<{ readonly supported?: boolean }>;
}

export interface CapabilitySources {
  readonly videoEncoder?: ConfigSupportProbe | undefined;
  readonly audioEncoder?: ConfigSupportProbe | undefined;
}

export interface FormatProbeInput {
  readonly width: number;
  readonly height: number;
  readonly framerate: number;
  readonly bitrate: number;
  readonly sampleRate: number;
  readonly numberOfChannels: number;
}

function globalProbe(name: "VideoEncoder" | "AudioEncoder"): ConfigSupportProbe | undefined {
  const ctor = (globalThis as unknown as Record<string, unknown>)[name];
  if (typeof ctor !== "function") return undefined;
  const candidate = ctor as unknown as ConfigSupportProbe;
  return typeof candidate.isConfigSupported === "function" ? candidate : undefined;
}

async function supports(probe: ConfigSupportProbe | undefined, config: Record<string, unknown>) {
  if (probe === undefined) return false;
  try {
    const result = await probe.isConfigSupported(config);
    return result.supported === true;
  } catch {
    // 抛错 = 这组参数不可用。不当成致命错误：探测的意义就是"不可用就换路子"
    return false;
  }
}

/**
 * 问运行时：H.264 / AAC 能不能编。
 *
 * `avc: { format: "avc" }` 是硬要求，不是可选项：默认的 `"annexb"` 产出的是带起始码的
 * 裸流，MP4 里要的是**长度前缀**样本 + `avcC` 描述。探测时问错格式，会出现
 * "探测说支持、封装时炸"这种最难查的错。
 */
export async function probeExportFormat(
  input: FormatProbeInput,
  sources: CapabilitySources = {},
): Promise<ExportFormatSupport> {
  const video = sources.videoEncoder ?? globalProbe("VideoEncoder");
  const audio = sources.audioEncoder ?? globalProbe("AudioEncoder");

  let codec: string | null = null;
  for (const candidate of H264_CODEC_CANDIDATES) {
    const ok = await supports(video, {
      codec: candidate,
      width: input.width,
      height: input.height,
      bitrate: input.bitrate,
      framerate: input.framerate,
      avc: { format: "avc" },
    });
    if (ok) {
      codec = candidate;
      break;
    }
  }

  const aac = await supports(audio, {
    codec: AAC_CODEC,
    sampleRate: input.sampleRate,
    numberOfChannels: input.numberOfChannels,
    bitrate: AAC_BITRATE,
  });

  return { codec, aac };
}
