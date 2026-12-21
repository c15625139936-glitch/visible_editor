/**
 * 工程包导入的编排（`P-07b`）：素材先传、文档后换，失败要回滚。
 *
 * 用例全部用假素材库（`AssetSink`），不打真网络也不碰 Supabase：
 * 这里要证的是**顺序与失败语义**，而不是上传本身能不能成。
 */
import { parseDoc } from "@repo/schema";
import type { Doc } from "@repo/schema";
import { describe, expect, it } from "vitest";
import { importProjectBundle } from "./project-bundle-import.ts";
import type { AssetSink } from "./project-bundle-import.ts";
import { buildProjectBundle } from "./project-bundle-io.ts";

function docWithAssets(): Doc {
  return parseDoc({
    version: 1,
    id: "p07b-import",
    title: "导入的包",
    canvas: { width: 320, height: 240 },
    scenes: [
      {
        id: "s1",
        name: "S1",
        duration: 1000,
        audio: [{ id: "a1", src: "https://old.example.com/voice.mp3", start: 0, duration: 1000 }],
        elements: [
          {
            id: "i1",
            type: "image",
            timing: { start: 0, duration: 1000 },
            transform: { x: 0, y: 0, width: 0.5, height: 0.5 },
            src: "https://old.example.com/cover.png",
          },
        ],
      },
    ],
  });
}

/** 造一个包：两个素材，取素材时按 URL 返回不同字节 */
async function makeBundle(doc: Doc = docWithAssets()): Promise<Uint8Array> {
  const result = await buildProjectBundle(doc, Date.now(), async (url) => ({
    bytes: new TextEncoder().encode(url),
    mime: url.endsWith(".png") ? "image/png" : "audio/mpeg",
  }));
  return result.bytes;
}

interface FakeSinkOptions {
  readonly failAt?: number;
}

function fakeSink(options: FakeSinkOptions = {}): AssetSink & {
  uploads: string[];
  removed: string[];
} {
  const uploads: string[] = [];
  const removed: string[] = [];
  let counter = 0;
  return {
    uploads,
    removed,
    upload: async (file) => {
      uploads.push(file.name);
      counter += 1;
      if (options.failAt === counter) {
        return { ok: false, error: { message: "存储配额不足" } };
      }
      return { ok: true, data: { assetId: `asset-${String(counter)}` } };
    },
    urlFor: async (assetId) => ({ ok: true, data: { url: `https://new.example.com/${assetId}` } }),
    remove: async (assetId) => {
      removed.push(assetId);
      return { ok: true, data: undefined };
    },
  };
}

describe("P-07b 导入：成功路径", () => {
  it("两个素材都传上去，文档里的旧地址全部换成新地址", async () => {
    const sink = fakeSink();
    const result = await importProjectBundle(await makeBundle(), sink);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.assetCount).toBe(2);
    const scene = result.doc.scenes[0]!;
    expect(scene.audio[0]?.src).toBe("https://new.example.com/asset-1");
    const image = scene.elements.find((element) => element.type === "image");
    expect(image?.type === "image" ? image.src : "").toBe("https://new.example.com/asset-2");
    // 上传顺序跟随文档出现顺序（音频在 elements 之前）
    expect(sink.uploads).toEqual(["000-voice.mp3", "001-cover.png"]);
  });

  it("包里没有素材：直接返回文档，不要求有素材库", async () => {
    const bare = parseDoc({
      version: 1,
      id: "bare",
      title: "没素材",
      canvas: { width: 320, height: 240 },
      scenes: [{ id: "s1", name: "S1", duration: 1000 }],
    });
    const bytes = await makeBundle(bare);
    const result = await importProjectBundle(bytes, null);
    expect(result.ok).toBe(true);
    expect(result.ok && result.assetCount).toBe(0);
  });
});

describe("P-07b 导入：失败路径", () => {
  it("没有素材库但包里有素材：明确拒绝，并说明先连项目", async () => {
    const result = await importProjectBundle(await makeBundle(), null);
    expect(result.ok).toBe(false);
    expect(result.ok ? "" : result.reason).toContain("没有连接项目素材库");
  });

  it("第二个素材上传失败：回滚第一个，且不返回文档", async () => {
    const sink = fakeSink({ failAt: 2 });
    const result = await importProjectBundle(await makeBundle(), sink);
    expect(result.ok).toBe(false);
    expect(result.ok ? "" : result.reason).toContain("上传失败");
    expect(result.ok ? "" : result.reason).toContain("存储配额不足");
    expect(sink.removed).toEqual(["asset-1"]);
  });

  it("包本身坏了（清单缺素材文件）：报清楚，一个素材都不传", async () => {
    const sink = fakeSink();
    const broken = new TextEncoder().encode("not a zip at all");
    const result = await importProjectBundle(broken, sink);
    expect(result.ok).toBe(false);
    expect(sink.uploads).toEqual([]);
  });
});
