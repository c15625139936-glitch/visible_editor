/**
 * 工程包的读写编排（`P-07b`）：打包与解包，都用注入的取素材函数，不打真网络。
 */
import { parseDoc } from "@repo/schema";
import type { Doc } from "@repo/schema";
import { describe, expect, it } from "vitest";
import { buildProjectBundle, readProjectBundle } from "./project-bundle-io.ts";
import { toArrayBuffer, writeZip } from "./project-zip.ts";

function docWithAssets(): Doc {
  return parseDoc({
    version: 1,
    id: "p07b-io",
    title: "包 I/O",
    canvas: { width: 320, height: 240 },
    scenes: [
      {
        id: "s1",
        name: "S1",
        duration: 1000,
        elements: [
          {
            id: "i1",
            type: "image",
            timing: { start: 0, duration: 1000 },
            transform: { x: 0, y: 0, width: 0.5, height: 0.5 },
            src: "https://cdn.example.com/cover.png",
          },
        ],
      },
    ],
  });
}

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);

describe("P-07b 打包", () => {
  it("素材进包、清单记 path/url/mime，读回来能对上", async () => {
    const result = await buildProjectBundle(docWithAssets(), Date.now(), async () => ({
      bytes: PNG_BYTES,
      mime: "image/png",
    }));
    expect(result.included).toBe(1);
    expect(result.skipped).toEqual([]);
    expect(result.fileName).toMatch(/^project-包-I-O-\d{8}-\d{4}\.zip$/);

    const read = await readProjectBundle(result.bytes);
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.manifest.assets).toHaveLength(1);
    expect(read.manifest.assets[0]?.url).toBe("https://cdn.example.com/cover.png");
    expect(read.manifest.assets[0]?.path).toBe("assets/000-cover.png");
    expect([...(read.files.get("assets/000-cover.png") ?? new Uint8Array())]).toEqual([...PNG_BYTES]);
    expect(read.manifest.doc.title).toBe("包 I/O");
  });

  it("某个素材取不到：不阻断导出，但如实记进 skipped", async () => {
    const result = await buildProjectBundle(docWithAssets(), Date.now(), async () => {
      throw new Error("CORS");
    });
    expect(result.included).toBe(0);
    expect(result.skipped).toHaveLength(1);
    expect(result.skipped[0]?.reason).toContain("CORS");
    const read = await readProjectBundle(result.bytes);
    expect(read.ok).toBe(true);
    expect(read.ok && read.manifest.assets).toEqual([]);
  });

  it("没有素材的文档：包里只有 project.json，照样能读", async () => {
    const bare = parseDoc({
      version: 1,
      id: "bare",
      title: "空",
      canvas: { width: 320, height: 240 },
      scenes: [{ id: "s1", name: "S1", duration: 1000 }],
    });
    const result = await buildProjectBundle(bare, Date.now(), async () => {
      throw new Error("不该被调用");
    });
    expect(result.included).toBe(0);
    const entries = await readProjectBundle(result.bytes);
    expect(entries.ok).toBe(true);
  });
});

describe("P-07b 解包", () => {
  it("不是 zip：说清「纯 JSON 请用导入工程」", async () => {
    const result = await readProjectBundle(new TextEncoder().encode('{"kind":"ve.project"}'));
    expect(result.ok).toBe(false);
    expect(result.ok ? "" : result.reason).toContain("不是工程包");
  });

  it("是 zip 但没有 project.json：提示可能是普通压缩包", async () => {
    const bytes = writeZip([{ path: "readme.txt", bytes: new TextEncoder().encode("hi") }]);
    const result = await readProjectBundle(bytes);
    expect(result.ok).toBe(false);
    expect(result.ok ? "" : result.reason).toContain("没有 project.json");
  });

  it("清单列了素材但包里没有这个文件：在上传之前就拒（避免写出半份作品）", async () => {
    const built = await buildProjectBundle(docWithAssets(), Date.now(), async () => ({
      bytes: PNG_BYTES,
      mime: "image/png",
    }));
    // 把素材条目从包里拿掉，只留清单
    const stripped = writeZip([{ path: "project.json", bytes: new TextEncoder().encode(JSON.stringify({
      kind: "ve.project",
      schemaVersion: 1,
      exportedAt: "",
      doc: docWithAssets(),
      assets: [{ path: "assets/000-cover.png", url: "https://cdn.example.com/cover.png", mime: "image/png" }],
    }, null, 2)) }]);
    expect(built.bytes.length).toBeGreaterThan(0);
    const result = await readProjectBundle(stripped);
    expect(result.ok).toBe(false);
    expect(result.ok ? "" : result.reason).toContain("缺素材文件：assets/000-cover.png");
  });

  it("toArrayBuffer 拷出的是独立内存（不共享原视图）", () => {
    const source = new Uint8Array([1, 2, 3]);
    const buffer = toArrayBuffer(source);
    source[0] = 9;
    expect(new Uint8Array(buffer)[0]).toBe(1);
  });
});
