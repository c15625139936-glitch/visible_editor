import { describe, expect, it } from "vitest";
import type { AudioCue, Doc } from "@repo/schema";
import { applyCommand, IMPLEMENTED_KINDS, invertCommand } from "./apply";
import { COMMAND_KINDS } from "./commands";
import type { AudioAddCommand, AudioMoveCommand, AudioPatchCommand, AudioTrimCommand, DocCommand } from "./commands";
import { uniqueAudioCueId } from "./ids";

const SRC = "https://cdn.example.com/bgm.mp3";

/** 场景 5000ms、两条 cue：`a-full`（0–2000 循环关）与 `a-loop`（1000–4000 循环开） */
function makeDoc(): Doc {
  const cue = (id: string, start: number, duration: number, loop = false): AudioCue => ({
    id,
    src: SRC,
    start,
    duration,
    volume: 1,
    loop,
    fadeIn: 0,
    fadeOut: 0,
  });
  return {
    version: 1,
    id: "doc-tml10",
    title: "TML-10 fixture",
    canvas: { width: 1920, height: 1080, background: "#FFFFFF" },
    scenes: [
      {
        id: "s1",
        name: "S1",
        duration: 5000,
        background: "#FFFFFF",
        elements: [],
        audio: [cue("a-full", 0, 2000), cue("a-loop", 1000, 3000, true)],
        animations: [],
      },
    ],
  } as unknown as Doc;
}

function scene0(doc: Doc) {
  const scene = doc.scenes[0];
  if (scene === undefined) throw new Error("fixture 无场景");
  return scene;
}

function ok(doc: Doc, command: DocCommand): Doc {
  const result = applyCommand(doc, command);
  if (!result.ok) throw new Error(`应成功却失败：${result.error.kind} ${result.error.message}`);
  return result.doc;
}

function err(doc: Doc, command: DocCommand): { kind: string; message: string } {
  const result = applyCommand(doc, command);
  if (result.ok) throw new Error("应失败却成功");
  return result.error;
}

/** 撤销一致：apply → invert → apply 必须回到原文档 */
function roundTrip(doc: Doc, command: DocCommand): Doc {
  const after = ok(doc, command);
  const inverse = invertCommand(doc, command);
  if (inverse === null) throw new Error(`逆命令为空：${command.kind}`);
  const rest = Array.isArray(inverse) ? inverse : [inverse];
  return rest.reduce((acc, item) => ok(acc, item), after);
}

describe("TML-10 命令表扩到 26 条 · A-05 扩到 27 条 · E-03 扩到 28 条 · E-08 扩到 29 条 · T-06 扩到 30 条 · A-03 扩到 31 条", () => {
  it("音频 5 条进入 kind 表与实现清单", () => {
    expect(COMMAND_KINDS).toHaveLength(31);
    expect(IMPLEMENTED_KINDS).toHaveLength(31);
    for (const kind of ["audio.add", "audio.move", "audio.patch", "audio.remove", "audio.trim"] as const) {
      expect(COMMAND_KINDS).toContain(kind);
      expect(IMPLEMENTED_KINDS).toContain(kind);
    }
  });
});

describe("audio.add / audio.remove", () => {
  it("追加到末尾，字段原样落地", () => {
    const next = ok(makeDoc(), {
      kind: "audio.add",
      sceneId: "s1",
      cue: { id: "a-new", src: SRC, start: 2000, duration: 1500, volume: 0.4, loop: false, fadeIn: 0, fadeOut: 0 },
    });
    const audio = scene0(next).audio;
    expect(audio).toHaveLength(3);
    expect(audio[2]).toMatchObject({ id: "a-new", start: 2000, duration: 1500, volume: 0.4 });
  });

  it("指定下标插入到中间", () => {
    const next = ok(makeDoc(), {
      kind: "audio.add",
      sceneId: "s1",
      index: 0,
      cue: { id: "a-new", src: SRC, start: 0, duration: 500, volume: 1, loop: false, fadeIn: 0, fadeOut: 0 },
    });
    expect(scene0(next).audio.map((cue) => cue.id)).toEqual(["a-new", "a-full", "a-loop"]);
  });

  it("id 重复、下标越界、超上限都报中文 VALIDATION", () => {
    const doc = makeDoc();
    const base = { src: SRC, start: 0, duration: 500, volume: 1, loop: false, fadeIn: 0, fadeOut: 0 };
    expect(err(doc, { kind: "audio.add", sceneId: "s1", cue: { id: "a-full", ...base } }).message).toContain("id 已存在");
    expect(err(doc, { kind: "audio.add", sceneId: "s1", index: 9, cue: { id: "x", ...base } }).message).toContain("越界");
    expect(err(doc, { kind: "audio.add", sceneId: "s1", index: -1, cue: { id: "x", ...base } }).message).toContain("越界");
  });

  it("cue 自身不合法（音量 >1 / src 非 URL）交给 schema 报错", () => {
    const doc = makeDoc();
    const bad = err(doc, {
      kind: "audio.add",
      sceneId: "s1",
      cue: { id: "a-bad", src: "nope", start: 0, duration: 500, volume: 1, loop: false, fadeIn: 0, fadeOut: 0 },
    });
    expect(bad.kind).toBe("VALIDATION");
    const loud = err(doc, {
      kind: "audio.add",
      sceneId: "s1",
      cue: { id: "a-loud", src: SRC, start: 0, duration: 500, volume: 1.5, loop: false, fadeIn: 0, fadeOut: 0 },
    });
    expect(loud.kind).toBe("VALIDATION");
  });

  it("非循环音频越过场景末尾被 acceptScene 挡住（不静默钳）", () => {
    const doc = makeDoc();
    const over = err(doc, {
      kind: "audio.add",
      sceneId: "s1",
      cue: { id: "a-over", src: SRC, start: 4000, duration: 2000, volume: 1, loop: false, fadeIn: 0, fadeOut: 0 },
    });
    expect(over.kind).toBe("VALIDATION");
    expect(over.message).toContain("超出场景时长");
  });

  it("删除后逆命令带快照与原下标，撤销回到原样", () => {
    const doc = makeDoc();
    const command = { kind: "audio.remove", sceneId: "s1", cueId: "a-full" } as const;
    const after = ok(doc, command);
    expect(scene0(after).audio.map((cue) => cue.id)).toEqual(["a-loop"]);
    const inverse = invertCommand(doc, command);
    expect(inverse).toEqual({
      kind: "audio.add",
      sceneId: "s1",
      cue: scene0(doc).audio[0],
      index: 0,
    });
    expect(roundTrip(doc, command)).toStrictEqual(doc);
  });

  it("删不存在 / 场景不存在分别 NOT_FOUND", () => {
    expect(err(makeDoc(), { kind: "audio.remove", sceneId: "s1", cueId: "nope" }).kind).toBe("NOT_FOUND");
    expect(err(makeDoc(), { kind: "audio.remove", sceneId: "s9", cueId: "a-full" }).kind).toBe("NOT_FOUND");
  });

  it("add 的逆是 remove，往返一致", () => {
    const doc = makeDoc();
    const command: AudioAddCommand = {
      kind: "audio.add",
      sceneId: "s1",
      cue: { id: "a-rt", src: SRC, start: 0, duration: 800, volume: 1, loop: false, fadeIn: 0, fadeOut: 0 },
    };
    expect(invertCommand(doc, command)).toEqual({ kind: "audio.remove", sceneId: "s1", cueId: "a-rt" });
    expect(roundTrip(doc, command)).toStrictEqual(doc);
  });
});

describe("audio.move / audio.trim", () => {
  it("移动起点：正常写、同值不产生空提交", () => {
    const doc = makeDoc();
    const command: AudioMoveCommand = { kind: "audio.move", sceneId: "s1", cueId: "a-full", startMs: 2000 };
    expect(scene0(ok(doc, command)).audio[0]?.start).toBe(2000);
    const same: AudioMoveCommand = { kind: "audio.move", sceneId: "s1", cueId: "a-full", startMs: 0 };
    const result = applyCommand(doc, same);
    expect(result.ok && result.doc).toBe(doc);
  });

  it("移动越界报错而不是钳：非循环挡、循环放行", () => {
    const doc = makeDoc();
    const over = err(doc, { kind: "audio.move", sceneId: "s1", cueId: "a-full", startMs: 4000 });
    expect(over.kind).toBe("VALIDATION");
    expect(over.message).toContain("超出场景时长");
    // loop cue 2000+3000 > 5000 也合法，起点可以推到末尾
    const looped = ok(doc, { kind: "audio.move", sceneId: "s1", cueId: "a-loop", startMs: 4000 });
    expect(scene0(looped).audio[1]?.start).toBe(4000);
  });

  it("负数 / 浮点起点报 VALIDATION", () => {
    const doc = makeDoc();
    expect(err(doc, { kind: "audio.move", sceneId: "s1", cueId: "a-full", startMs: -1 }).message).toContain("非负整数");
    expect(err(doc, { kind: "audio.move", sceneId: "s1", cueId: "a-full", startMs: 10.5 }).message).toContain("非负整数");
  });

  it("裁时长：只改 duration，不动 start；0 与非整数被拒", () => {
    const doc = makeDoc();
    const command: AudioTrimCommand = { kind: "audio.trim", sceneId: "s1", cueId: "a-full", durationMs: 1200 };
    const after = ok(doc, command);
    expect(scene0(after).audio[0]).toMatchObject({ id: "a-full", start: 0, duration: 1200 });
    expect(err(doc, { kind: "audio.trim", sceneId: "s1", cueId: "a-full", durationMs: 0 }).message).toContain("≥1");
    expect(err(doc, { kind: "audio.trim", sceneId: "s1", cueId: "a-full", durationMs: 1.5 }).message).toContain("≥1");
  });

  it("裁到越界被拒、循环音频可越过场景末尾", () => {
    const doc = makeDoc();
    const over = err(doc, { kind: "audio.trim", sceneId: "s1", cueId: "a-full", durationMs: 6000 });
    expect(over.kind).toBe("VALIDATION");
    expect(over.message).toContain("超出场景时长");
    const looped = ok(doc, { kind: "audio.trim", sceneId: "s1", cueId: "a-loop", durationMs: 9000 });
    expect(scene0(looped).audio[1]?.duration).toBe(9000);
  });

  it("move / trim 的逆都回原值", () => {
    const doc = makeDoc();
    expect(roundTrip(doc, { kind: "audio.move", sceneId: "s1", cueId: "a-loop", startMs: 2000 })).toStrictEqual(doc);
    expect(roundTrip(doc, { kind: "audio.trim", sceneId: "s1", cueId: "a-full", durationMs: 900 })).toStrictEqual(doc);
  });
});

describe("audio.patch", () => {
  it("白名单五条都能改", () => {
    const doc = makeDoc();
    const cases: Array<[string, unknown, unknown]> = [
      ["volume", 0.2, 0.2],
      ["loop", true, true],
      ["fadeIn", 300, 300],
      ["fadeOut", 500, 500],
      ["src", "https://cdn.example.com/other.mp3", "https://cdn.example.com/other.mp3"],
    ];
    for (const [path, value, expected] of cases) {
      const command: AudioPatchCommand = { kind: "audio.patch", sceneId: "s1", cueId: "a-full", path, value };
      const after = ok(doc, command);
      expect((scene0(after).audio[0] as unknown as Record<string, unknown>)[path]).toBe(expected);
      expect(roundTrip(doc, command)).toStrictEqual(doc);
    }
  });

  it("id / start / duration 走补丁一律 VALIDATION（各走 remove+add / move / trim）", () => {
    const doc = makeDoc();
    for (const path of ["id", "start", "duration", "startMs"]) {
      const message = err(doc, { kind: "audio.patch", sceneId: "s1", cueId: "a-full", path, value: 1 }).message;
      expect(message).toContain("路径禁写");
    }
  });

  it("值域仍由 schema 兜底：volume 1.5 失败", () => {
    const doc = makeDoc();
    const result = err(doc, { kind: "audio.patch", sceneId: "s1", cueId: "a-full", path: "volume", value: 1.5 });
    expect(result.kind).toBe("VALIDATION");
  });
});

describe("uniqueAudioCueId", () => {
  it("第一个空位是 cue，冲突时 -2 递增，且只看场景内 audio", () => {
    const doc = makeDoc();
    const scene = scene0(doc);
    expect(uniqueAudioCueId(scene)).toBe("cue");
    const taken = { ...scene, audio: [{ ...scene.audio[0]!, id: "cue" }] };
    expect(uniqueAudioCueId(taken)).toBe("cue-2");
    expect(uniqueAudioCueId(scene, "a-full")).toBe("a-full-2");
    // 元素 id 与 cue id 不共享命名空间
    expect(uniqueAudioCueId({ ...scene, elements: [] }, "cue")).toBe("cue");
  });
});
