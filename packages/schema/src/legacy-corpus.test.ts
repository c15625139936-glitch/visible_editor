/**
 * X14-c 存量语料校验报告。
 *
 * **诚实声明**：本仓库自 `ad343b1`（骨架基线）起 schema 未变过、`SCHEMA_VERSION` 一直是 1，
 * 因此**没有任何真实的历史 payload 可供校验**。这里 7 条语料是按「读侧最可能遇到的形态
 * 偏差」合成的，作用是：① 把 `coerceDoc` 的边界定死；② 让每次改 schema 时自动重跑。
 * 一旦真有线上存量数据，只需把它们塞进 CORPUS 即可复用同一套判据。
 */
import { describe, expect, it } from "vitest";
import { coerceDoc } from "./coerce";
import { UnsupportedVersionError } from "./migrate";

const shape = (id: string, patch: Record<string, unknown> = {}): Record<string, unknown> => ({
  id,
  type: "shape",
  shape: "rect",
  transform: { x: 0.1, y: 0.2, width: 0.2, height: 0.1 },
  timing: { start: 0, duration: 1000 },
  opacity: 1,
  zIndex: 0,
  locked: false,
  ...patch,
});

const baseDoc = (): Record<string, unknown> => ({
  version: 1,
  id: "doc_corpus",
  title: "语料",
  canvas: { width: 1280, height: 720, background: "#FFFFFF", fps: 30 },
  scenes: [
    {
      id: "scene-1",
      name: "场景",
      duration: 3000,
      background: "#FFFFFF",
      elements: [shape("s1")],
      audio: [],
      animations: [],
    },
  ],
});

interface Case {
  readonly name: string;
  readonly build: () => unknown;
  /** 期望：ok = 修到；throw = 修不动必须抛（名字用于报错文案） */
  readonly expect: "ok" | "throw";
  readonly verify: (doc: ReturnType<typeof coerceDoc>["doc"]) => void;
}

const CASES: readonly Case[] = [
  {
    name: "clean（现状文档，不该被修补）",
    build: baseDoc,
    expect: "ok",
    verify: () => undefined,
  },
  {
    name: "missing-version（version 字段引入之前的 payload）",
    build: () => {
      const doc = baseDoc();
      delete doc["version"];
      return doc;
    },
    expect: "ok",
    verify: (doc) => {
      expect(doc.version).toBe(1);
    },
  },
  {
    name: "null-defaults（可选字段被写成 null：canvas + 元素）",
    build: () => {
      const doc = baseDoc();
      doc["canvas"] = { width: 1280, height: 720, background: null, fps: null };
      const element = ((doc["scenes"] as Record<string, unknown>[])[0]!["elements"] as Record<string, unknown>[])[0]!;
      element["opacity"] = null;
      element["zIndex"] = null;
      element["locked"] = null;
      return doc;
    },
    expect: "ok",
    verify: (doc) => {
      expect(doc.canvas.fps).toBe(30);
      expect(doc.canvas.background).toBe("#FFFFFF");
      const el = doc.scenes[0]!.elements[0]!;
      expect(el.opacity).toBe(1);
      expect(el.zIndex).toBe(0);
      expect(el.locked).toBe(false);
    },
  },
  {
    name: "unknown-keys（多出 doc / scene / element 一层键）",
    build: () => {
      const doc = baseDoc();
      doc["props"] = { theme: "dark" };
      const scene = (doc["scenes"] as Record<string, unknown>[])[0]!;
      scene["theme"] = "dark";
      (scene["elements"] as Record<string, unknown>[])[0]!["extra"] = 1;
      return doc;
    },
    expect: "ok",
    verify: (doc) => {
      expect(doc).not.toHaveProperty("props");
      expect(doc.scenes[0]).not.toHaveProperty("theme");
      expect(doc.scenes[0]!.elements[0]).not.toHaveProperty("extra");
    },
  },
  {
    name: "null-in-keyframe（关键帧 easing 写成 null）",
    build: () => {
      const doc = baseDoc();
      const scene = (doc["scenes"] as Record<string, unknown>[])[0]!;
      scene["animations"] = [
        {
          targetId: "s1",
          property: "opacity",
          keyframes: [
            { t: 0, value: 1, easing: null },
            { t: 1000, value: 0, easing: null },
          ],
        },
      ];
      return doc;
    },
    expect: "ok",
    verify: (doc) => {
      const track = doc.scenes[0]!.animations[0]!;
      expect(track.keyframes[0]!.easing).toBe("linear");
      expect(track.keyframes[1]!.easing).toBe("linear");
    },
  },
  {
    name: "broken-required（元素缺 timing：不许编造）",
    build: () => {
      const doc = baseDoc();
      const element = ((doc["scenes"] as Record<string, unknown>[])[0]!["elements"] as Record<string, unknown>[])[0]!;
      delete element["timing"];
      return doc;
    },
    expect: "throw",
    verify: () => undefined,
  },
  {
    name: "wrong-version（version 0：不许假装能升）",
    build: () => {
      const doc = baseDoc();
      doc["version"] = 0;
      return doc;
    },
    expect: "throw",
    verify: () => undefined,
  },
];

describe("X14-c 存量语料校验报告", () => {
  it("7 条语料全部按预期处理，并打印报告", () => {
    const report = CASES.map((item) => {
      let outcome = "ok";
      let noteCount = 0;
      let firstNote = "";
      try {
        const result = coerceDoc(item.build());
        item.verify(result.doc);
        noteCount = result.notes.length;
        firstNote = result.notes[0] ?? "";
        if (item.expect === "throw") outcome = "exp-throw-but-ok";
      } catch (error) {
        if (error instanceof UnsupportedVersionError) outcome = "unsupported-version";
        else if (item.expect === "throw") outcome = "throw";
        else outcome = `throw:${error instanceof Error ? error.name : String(error)}`;
        item.verify(undefined as never);
      }
      return { name: item.name, expect: item.expect, outcome, notes: noteCount, firstNote };
    });
    console.table(report);

    for (const [index, item] of CASES.entries()) {
      const row = report[index]!;
      if (item.expect === "ok") {
        expect(row.outcome, `语料「${item.name}」应当被修到`).toBe("ok");
      } else {
        expect(row.outcome, `语料「${item.name}」应当抛`).toMatch(/throw|unsupported-version/);
      }
    }
    // 合起来要证明两件事：干净文档不被乱修、坏文档不被静默放过
    expect(report[0]!.notes).toBe(0);
    expect(report.filter((row) => row.expect === "throw")).toHaveLength(2);
  });
});
