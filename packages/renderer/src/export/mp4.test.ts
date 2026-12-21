/**
 * MP4 封装适配器（`T60 = P-05`）：用**真 mp4-muxer** 跑一遍，验字节形状而不是只验"函数被调了"。
 *
 * node 里没有 WebCodecs，库只按 `chunk instanceof EncodedVideoChunk` 认对象，之后读
 * `type / timestamp / duration / byteLength / copyTo`：给一个恰好满足这几样的替身，
 * 就能把整条适配器驱动起来（与 `exporter.test.ts` 里 webm 那几条同法）。
 *
 * 守三件事：
 * 1. 产物是**真 MP4**（`ftyp` 在 4 字节处、`moov` 在 `mdat` 之前 = fastStart 生效）；
 * 2. 视频轨真的是 `avc1` + `avcC`，音轨真的是 `mp4a`（不是"配了 AAC 却写成别的"）；
 * 3. 编码器不给 avcC 时**我们**抛人话，而不是让库在 finalize 里报 `not iterable`。
 */
import { afterEach, describe, expect, it } from "vitest";
import { createMp4Muxer } from "./mp4";

const AVC_DESCRIPTION = new Uint8Array([0x01, 0x42, 0xe0, 0x1e, 0xff, 0xe1, 0x00, 0x04]);

class ChunkStub {
  readonly byteLength: number;
  private readonly data: Uint8Array;
  constructor(
    readonly type: "key" | "delta",
    readonly timestamp: number,
    readonly duration: number,
  ) {
    this.data = new Uint8Array([0x00, 0x00, 0x00, 0x02, 0x65, 0x88]);
    this.byteLength = this.data.byteLength;
  }
  copyTo(destination: Uint8Array): void {
    destination.set(this.data);
  }
}

function ascii(bytes: Uint8Array, from: number, length: number): string {
  return String.fromCharCode(...bytes.subarray(from, from + length));
}

function findAscii(bytes: Uint8Array, needle: string): number {
  const pattern = [...needle].map((char) => char.charCodeAt(0));
  for (let offset = 0; offset + pattern.length <= bytes.length; offset += 1) {
    let hit = true;
    for (let index = 0; index < pattern.length; index += 1) {
      if (bytes[offset + index] !== pattern[index]) {
        hit = false;
        break;
      }
    }
    if (hit) return offset;
  }
  return -1;
}

const scope = globalThis as { EncodedVideoChunk?: unknown; EncodedAudioChunk?: unknown };
let previousVideo: unknown;
let previousAudio: unknown;

function stubCodecs(): void {
  previousVideo = scope.EncodedVideoChunk;
  previousAudio = scope.EncodedAudioChunk;
  scope.EncodedVideoChunk = ChunkStub;
  scope.EncodedAudioChunk = ChunkStub;
}

function restoreCodecs(): void {
  scope.EncodedVideoChunk = previousVideo;
  scope.EncodedAudioChunk = previousAudio;
}

afterEach(restoreCodecs);

describe("createMp4Muxer", () => {
  it("真封装：ftyp/isom 打头，moov 在 mdat 之前，视频 avc1+avcC，音频 mp4a", () => {
    stubCodecs();
    const muxer = createMp4Muxer({
      container: "mp4",
      codec: "AVC",
      width: 64,
      height: 36,
      frameRate: 30,
      durationMs: 66,
      audio: { codec: "AAC", sampleRate: 48_000, numberOfChannels: 2 },
    });

    const meta = {
      decoderConfig: { codec: "avc1.42E01E", description: AVC_DESCRIPTION },
    } as unknown as EncodedVideoChunkMetadata;
    muxer.addVideoChunk(new ChunkStub("key", 0, 33_333) as unknown as EncodedVideoChunk, meta);
    muxer.addVideoChunk(new ChunkStub("delta", 33_333, 33_333) as unknown as EncodedVideoChunk, meta);
    muxer.addAudioChunk?.(new ChunkStub("key", 0, 21_333) as unknown as EncodedAudioChunk, {
      decoderConfig: { codec: "mp4a.40.2", sampleRate: 48_000, numberOfChannels: 2 },
    } as unknown as EncodedAudioChunkMetadata);
    muxer.finalize();

    const bytes = new Uint8Array(muxer.toArrayBuffer());
    // 4 字节 size + "ftyp"
    expect(ascii(bytes, 4, 4)).toBe("ftyp");
    expect(ascii(bytes, 8, 4)).toBe("isom");

    const moov = findAscii(bytes, "moov");
    const mdat = findAscii(bytes, "mdat");
    expect(moov).toBeGreaterThan(0);
    expect(mdat).toBeGreaterThan(moov);

    expect(findAscii(bytes, "avc1")).toBeGreaterThan(0);
    expect(findAscii(bytes, "avcC")).toBeGreaterThan(0);
    expect(findAscii(bytes, "mp4a")).toBeGreaterThan(0);
    // avcC 里必须真的带着编码器给的描述字节，不是空盒
    const avcC = findAscii(bytes, "avcC");
    expect([...bytes.subarray(avcC + 4, avcC + 4 + AVC_DESCRIPTION.byteLength)]).toEqual([
      ...AVC_DESCRIPTION,
    ]);
  });

  it("编码器没给 avcC 描述 → 第一帧就抛人话，不留到最后报 not iterable", () => {
    stubCodecs();
    const muxer = createMp4Muxer({
      container: "mp4",
      codec: "AVC",
      width: 64,
      height: 36,
      frameRate: 30,
      durationMs: 33,
    });
    expect(() =>
      muxer.addVideoChunk(new ChunkStub("key", 0, 33_333) as unknown as EncodedVideoChunk, {
        decoderConfig: { codec: "avc1.42E01E" },
      } as unknown as EncodedVideoChunkMetadata),
    ).toThrowError(/avcC/);
  });

  it("没有音轨时 MP4 里不许出现 mp4a（空轨等于给播放器埋一个静音坑）", () => {
    stubCodecs();
    const muxer = createMp4Muxer({
      container: "mp4",
      codec: "AVC",
      width: 64,
      height: 36,
      frameRate: 30,
      durationMs: 33,
    });
    muxer.addVideoChunk(new ChunkStub("key", 0, 33_333) as unknown as EncodedVideoChunk, {
      decoderConfig: { codec: "avc1.42E01E", description: AVC_DESCRIPTION },
    } as unknown as EncodedVideoChunkMetadata);
    muxer.finalize();
    expect(findAscii(new Uint8Array(muxer.toArrayBuffer()), "mp4a")).toBe(-1);
  });
});
