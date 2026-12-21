/**
 * MP4 封装适配器（`T60 = P-05`）：`mp4-muxer` → `ExportMuxer`。
 *
 * ## 与 WebM 适配器的三处不同，都是有原因的
 * 1. **不做 `writeWebmDuration` 那种时长回写**。`webm-muxer` 不读逐帧 duration，所以要
 *    事后去改容器字节（见 `exporter.ts` 里那一大段注释）。`mp4-muxer` 的 `stts` 是拿
 *    `chunk.duration` 累出来的，我们喂的每帧都带 duration，末帧也带了，所以**不需要补偿**。
 *    这里刻意不做，因为多改一次字节就多一处靠猜的地方。
 * 2. **要 avcC**。H.264 在 MP4 里必须是长度前缀样本 + `avcC`（AVCDecoderConfigurationRecord），
 *    而 `avcC` 只从 `meta.decoderConfig.description` 来。编码器没给就会在 `finalize()` 里
 *    报一句库内部的 `not iterable`——对排查毫无帮助，所以在第一帧就翻译成人话抛出去。
 * 3. **AAC 不需要我们补 description**。库自己按 LC/采样率/声道数合成 AudioSpecificConfig
 *    （`generateMpeg4AudioSpecificConfig`），比我们手拼更可靠。
 *
 * ## `fastStart: "in-memory"`
 * moov 放在文件前面，边下边播才不会白等整段。代价是 finalize 时要把所有块在内存里
 * 再走一遍——`ArrayBufferTarget` 本身就已经把整片攒在内存里了，所以这是"多一份拷贝"，
 * 不是"新增一整份缓冲"。5 分钟 1080p 在这个量级下可以接受；真嫌大再换
 * `{ expectedVideoChunks }`（要先知道帧数，`planFrames` 是现成的，但不为省这点内存增加状态）。
 */
import { ArrayBufferTarget, Muxer } from "mp4-muxer";
import type { ExportMuxer, ExportMuxerFactory } from "./exporter";

export const createMp4Muxer: ExportMuxerFactory = ({ width, height, frameRate, audio }) => {
  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: { codec: "avc", width, height, frameRate },
    // 与 WebM 侧同一条纪律：没有音轨就一个字都不配，否则容器里永远挂一条空轨
    ...(audio === undefined
      ? {}
      : {
          audio: {
            codec: "aac" as const,
            sampleRate: audio.sampleRate,
            numberOfChannels: audio.numberOfChannels,
          },
        }),
    fastStart: "in-memory",
  });

  const adapter: ExportMuxer = {
    addVideoChunk(chunk, meta) {
      const description = meta?.decoderConfig?.description;
      if (description === undefined) {
        throw new Error(
          "MP4 封装失败：编码器没有给出 avcC 描述（decoderConfig.description），写不出可播放的 MP4",
        );
      }
      muxer.addVideoChunk(chunk, meta);
    },
    addAudioChunk(chunk, meta) {
      // AAC 的 AudioSpecificConfig 由库合成，meta 可以没有 description
      muxer.addAudioChunk(chunk, meta);
    },
    finalize() {
      muxer.finalize();
    },
    toArrayBuffer() {
      return target.buffer;
    },
  };
  return adapter;
};
