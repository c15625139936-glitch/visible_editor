/** X14-a 读入修补：只修「有 schema 依据」的三类，必填缺失照旧抛。 */
import { describe, expect, it } from "vitest";
import { SCHEMA_VERSION } from "./constants";
import { coerceDoc } from "./coerce";
import { UnsupportedVersionError } from "./migrate";
import { parseDoc } from "./parse";

function legacyDoc(): Record<string, unknown> {
  return {
    version: SCHEMA_VERSION,
    id: "doc_legacy",
    title: "存量作品",
    canvas: { width: 1280, height: 720, background: "#FFFFFF", fps: 30 },
    scenes: [
      {
        id: "scene_1",
        name: "开场",
        duration: 5000,
        background: "#0F172A",
        elements: [
          {
            id: "title_1",
            type: "text",
            text: "标题",
            transform: { x: 0.1, y: 0.4, width: 0.8, height: 0.2 },
            timing: { start: 0, duration: 3000 },
            opacity: 1,
            zIndex: 1,
            locked: false,
            style: { fontSize: 64 },
          },
        ],
        audio: [],
        animations: [],
      },
    ],
  };
}

describe("X14-a coerceDoc", () => {
  it("干净文档原样通过，notes 为空（不做多余修补）", () => {
    const result = coerceDoc(legacyDoc());
    expect(result.notes).toEqual([]);
    expect(result.doc.id).toBe("doc_legacy");
    expect(() => parseDoc(result.doc)).not.toThrow();
  });

  it("version 缺失 → 按当前版本处理，并留一条 note", () => {
    const raw = legacyDoc();
    delete raw["version"];
    const result = coerceDoc(raw);
    expect(result.doc.version).toBe(SCHEMA_VERSION);
    expect(result.notes.some((note) => note.includes("version"))).toBe(true);
  });

  it("canvas 的 null 字段删掉后回落到 schema 默认值（30fps / 白底）", () => {
    const raw = legacyDoc();
    (raw["canvas"] as Record<string, unknown>)["fps"] = null;
    (raw["canvas"] as Record<string, unknown>)["background"] = null;
    const result = coerceDoc(raw);
    expect(result.doc.canvas.fps).toBe(30);
    expect(result.doc.canvas.background).toBe("#FFFFFF");
    expect(result.notes.filter((note) => note.includes("canvas."))).toHaveLength(2);
  });

  it("元素上的 null（opacity / zIndex / locked）删掉后回落默认", () => {
    const raw = legacyDoc();
    const element = ((raw["scenes"] as Record<string, unknown>[])[0]!["elements"] as Record<string, unknown>[])[0]!;
    element["opacity"] = null;
    element["zIndex"] = null;
    element["locked"] = null;
    const result = coerceDoc(raw);
    const parsed = result.doc.scenes[0]!.elements[0]!;
    expect(parsed.opacity).toBe(1);
    expect(parsed.zIndex).toBe(0);
    expect(parsed.locked).toBe(false);
    expect(result.notes).toHaveLength(3);
  });

  it("未知键由 zod 点名后丢弃，不影响其它字段", () => {
    const raw = legacyDoc();
    raw["props"] = { theme: "dark" };
    const element = ((raw["scenes"] as Record<string, unknown>[])[0]!["elements"] as Record<string, unknown>[])[0]!;
    element["extra"] = 1;
    const result = coerceDoc(raw);
    expect(result.notes.some((note) => note.includes("props"))).toBe(true);
    expect(result.notes.some((note) => note.includes("extra"))).toBe(true);
    expect(result.doc.scenes[0]!.elements[0]!.id).toBe("title_1");
  });

  it("必填字段缺失（transform）不补，照旧抛", () => {
    const raw = legacyDoc();
    const element = ((raw["scenes"] as Record<string, unknown>[])[0]!["elements"] as Record<string, unknown>[])[0]!;
    delete element["transform"];
    expect(() => coerceDoc(raw)).toThrow();
  });

  it("version 不是当前版本 → UnsupportedVersionError，不假装能升", () => {
    const raw = legacyDoc();
    raw["version"] = 0;
    expect(() => coerceDoc(raw)).toThrow(UnsupportedVersionError);
  });

  it("入参不被就地修改", () => {
    const raw = legacyDoc();
    delete raw["version"];
    coerceDoc(raw);
    expect("version" in raw).toBe(false);
  });
});
