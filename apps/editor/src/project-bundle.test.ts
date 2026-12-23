/**
 * 工程包的清单与改写规则（`P-07b`，纯函数）。
 */
import { parseDoc } from "@repo/schema";
import type { Doc } from "@repo/schema";
import { describe, expect, it } from "vitest";
import { AUDIO_SRC, INITIAL_DOC } from "./fixture.ts";
import {
  BUNDLE_MANIFEST,
  buildBundleManifest,
  bundleAssetPath,
  bundleFileName,
  collectAssetUrls,
  isZipBytes,
  manifestText,
  parseBundleManifest,
  rewriteAssetUrls,
} from "./project-bundle.ts";
import { buildProjectFile } from "./project-file.ts";

/** 一份带图片、海报与音频的文档：三处引用、两个不同 URL */
function docWithAssets(): Doc {
  return parseDoc({
    version: 1,
    id: "p07b",
    title: "包测试",
    canvas: { width: 640, height: 360 },
    scenes: [
      {
        id: "s1",
        name: "S1",
        duration: 1000,
        audio: [{ id: "a1", src: "https://cdn.example.com/voice.mp3", start: 0, duration: 1000 }],
        elements: [
          {
            id: "i1",
            type: "image",
            timing: { start: 0, duration: 1000 },
            transform: { x: 0, y: 0, width: 0.5, height: 0.5 },
            src: "https://cdn.example.com/cover.png",
          },
          {
            id: "v1",
            type: "video",
            timing: { start: 0, duration: 1000 },
            transform: { x: 0, y: 0, width: 0.5, height: 0.5 },
            src: "https://cdn.example.com/clip.mp4",
            poster: "https://cdn.example.com/cover.png",
          },
        ],
      },
    ],
  });
}

describe("P-07b 收集与命名", () => {
  it("素材 URL 去重且保序：海报与图片是同一张只算一次", () => {
    expect(collectAssetUrls(docWithAssets())).toEqual([
      "https://cdn.example.com/voice.mp3",
      "https://cdn.example.com/cover.png",
      "https://cdn.example.com/clip.mp4",
    ]);
  });

  it("fixture 里两条音频指向同一个 URL：只收一次", () => {
    expect(collectAssetUrls(INITIAL_DOC)).toEqual([AUDIO_SRC]);
  });

  it("fixture 的示例音频不依赖任何服务在线（不写死 host/端口）", () => {
    // 判据一：是 data: URL，不是 http(s)://——后者意味着某个 origin 必须在线。
    expect(AUDIO_SRC.startsWith("data:audio/wav;base64,")).toBe(true);
    // 判据二：过 schema 的 z.url()——fixture 能 parseDoc 成功就是因为这条成立。
    expect(parseDoc(INITIAL_DOC).scenes[0]?.audio[0]?.src).toBe(AUDIO_SRC);
    // 判据三：整体上没有任何 localhost / 127.0.0.1——回归守卫。
    expect(JSON.stringify(INITIAL_DOC)).not.toMatch(/localhost|127\.0\.0\.1/);
  });

  it("包内路径：三位序号保序、非法字符压 -、扩展名优先取原名、否则按 MIME 兜底", () => {
    expect(bundleAssetPath("https://x.com/a/cover.png", 0, "image/png")).toBe("assets/000-cover.png");
    expect(bundleAssetPath("https://x.com/a/my%20photo", 7, "image/jpeg")).toBe("assets/007-my-20photo.jpg");
    expect(bundleAssetPath("https://x.com/a/blob?id=9", 12, "video/mp4")).toBe("assets/012-blob.mp4");
    expect(bundleAssetPath("data:image/png;base64,AAAA", 3, "")).toBe("assets/003-asset.bin");
  });

  it("包名与 JSON 同一套：只换扩展名", () => {
    expect(bundleFileName("示例演示", "20261221-2017")).toBe("project-示例演示-20261221-2017.zip");
  });

  it("zip 魔数判定", () => {
    expect(isZipBytes(new Uint8Array([0x50, 0x4b, 0x03, 0x04]))).toBe(true);
    expect(isZipBytes(new TextEncoder().encode("{\"kind\""))).toBe(false);
    expect(isZipBytes(new Uint8Array([0x50]))).toBe(false);
  });
});

describe("P-07b 清单解析", () => {
  const base = buildProjectFile(INITIAL_DOC, Date.now());

  it("没有 assets 字段（纯 JSON 改名成 .zip）：当没有素材的包，不算错", () => {
    const parsed = parseBundleManifest(manifestText({ ...base, assets: [] }));
    expect(parsed.ok).toBe(true);
    expect(parsed.ok && parsed.manifest.assets).toEqual([]);
  });

  it("assets 不是数组 / 条目缺字段：给具体原因", () => {
    const notArray = parseBundleManifest(JSON.stringify({ ...base, assets: "x" }));
    expect(notArray.ok).toBe(false);
    expect(notArray.ok ? "" : notArray.reason).toBe("工程包里的 assets 不是数组");

    const missing = parseBundleManifest(JSON.stringify({ ...base, assets: [{ path: "assets/a.png" }] }));
    expect(missing.ok).toBe(false);
    expect(missing.ok ? "" : missing.reason).toContain("缺 path 或 url");
  });

  it("清单里的 doc 照样过工程文件那套校验（kind 不对就拒）", () => {
    const parsed = parseBundleManifest(JSON.stringify({ kind: "other", schemaVersion: 1, doc: {} }));
    expect(parsed.ok).toBe(false);
    expect(parsed.ok ? "" : parsed.reason).toContain("缺少 \"kind\": \"ve.project\"");
  });

  it("带素材的清单能原样读回来", () => {
    const manifest = buildBundleManifest(base, [
      { path: `assets/000-cover.png`, url: "https://cdn.example.com/cover.png", mime: "image/png" },
    ]);
    const parsed = parseBundleManifest(manifestText(manifest));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.manifest.assets).toHaveLength(1);
    expect(parsed.manifest.doc.title).toBe(INITIAL_DOC.title);
  });
});

describe("P-07b 改写引用", () => {
  it("把文档里所有等于旧 URL 的字符串换成新地址（含 poster 与音频）", () => {
    const mapping = new Map([
      ["https://cdn.example.com/cover.png", "https://new.example.com/assets/1.png"],
      ["https://cdn.example.com/voice.mp3", "https://new.example.com/assets/2.mp3"],
    ]);
    const next = rewriteAssetUrls(docWithAssets(), mapping);
    const scene = next.scenes[0]!;
    expect(scene.audio[0]?.src).toBe("https://new.example.com/assets/2.mp3");
    const image = scene.elements.find((element) => element.type === "image");
    const video = scene.elements.find((element) => element.type === "video");
    expect(image?.type === "image" ? image.src : "").toBe("https://new.example.com/assets/1.png");
    expect(video?.type === "video" ? video.poster : "").toBe("https://new.example.com/assets/1.png");
    // 没在表里的地址不动
    expect(video?.type === "video" ? video.src : "").toBe("https://cdn.example.com/clip.mp4");
  });

  it("不改原文档（深拷贝，历史栈的快照才稳定）", () => {
    const original = docWithAssets();
    rewriteAssetUrls(original, new Map([["https://cdn.example.com/cover.png", "https://n/1.png"]]));
    const image = original.scenes[0]?.elements.find((element) => element.type === "image");
    expect(image?.type === "image" ? image.src : "").toBe("https://cdn.example.com/cover.png");
  });

  it("清单文件名固定 project.json（导入端只认这一个位置）", () => {
    expect(BUNDLE_MANIFEST).toBe("project.json");
  });
});
