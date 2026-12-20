import { describe, expect, it } from "vitest";
import { safeParseDoc } from "@repo/schema";
import type { Doc, TextElement } from "@repo/schema";
import { applyCommand, IMPLEMENTED_KINDS, invertCommand } from "./apply";
import { COMMAND_KINDS, type DocCommand, type ElementTransformCommand } from "./commands";

function makeDoc(): Doc {
  const raw = {
    version: 1,
    id: "doc-t26",
    title: "T26-a fixture",
    canvas: { width: 1920, height: 1080, background: "#FFFFFF" },
    scenes: [
      {
        id: "s1",
        name: "S1",
        duration: 5000,
        elements: [
          {
            id: "t1",
            type: "text",
            text: "hi",
            transform: { x: 0.1, y: 0.1, width: 0.3, height: 0.2 },
            timing: { start: 0, duration: 3000 },
            style: { fontSize: 32 },
          },
        ],
        audio: [],
        animations: [
          {
            targetId: "t1",
            property: "x",
            keyframes: [
              { t: 0, value: 0.1 },
              { t: 1000, value: 0.5 },
              { t: 2000, value: 0.3 },
            ],
          },
        ],
      },
    ],
  };
  const result = safeParseDoc(raw);
  if (!result.success) throw new Error("fixture 不合法：" + JSON.stringify(result.error.issues));
  return result.data;
}

function scene0(doc: Doc) {
  const scene = doc.scenes[0];
  if (scene === undefined) throw new Error("fixture 无场景");
  return scene;
}

function element0(doc: Doc): TextElement {
  const element = scene0(doc).elements[0];
  if (element === undefined || element.type !== "text") throw new Error("fixture 无 text 元素");
  return element;
}

function patch(path: string, value: unknown): DocCommand {
  return { kind: "element.patch", sceneId: "s1", elementId: "t1", path, value };
}

describe("applyCommand · element.patch（T26-a）", () => {
  it("改 timing.start：只换被触到的分支，原 doc 不变", () => {
    const doc = makeDoc();
    const before = element0(doc);
    const result = applyCommand(doc, patch("timing.start", 500));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const after = element0(result.doc);
    expect(after.timing.start).toBe(500);
    expect(after.transform).toBe(before.transform);
    expect(after.style).toBe(before.style);
    expect(scene0(result.doc).animations).toBe(scene0(doc).animations);
    expect(before.timing.start).toBe(0);
  });

  it("timing 超出场景时长 → VALIDATION（schema 兜底）", () => {
    const result = applyCommand(makeDoc(), patch("timing.duration", 6000));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe("VALIDATION");
  });

  it("start 顶到场景末尾 → VALIDATION", () => {
    const result = applyCommand(makeDoc(), patch("timing.start", 5000));
    expect(result.ok).toBe(false);
  });

  it("禁写根段 props → VALIDATION", () => {
    const result = applyCommand(makeDoc(), patch("props", { x: 1 }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe("VALIDATION");
  });

  it("三层路径 → VALIDATION，不静默忽略", () => {
    const result = applyCommand(makeDoc(), patch("style.color.deep", "#000000"));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.message).toContain("最多两层");
  });

  it("元素不存在 → NOT_FOUND", () => {
    const result = applyCommand(makeDoc(), patch("timing.start", 100));
    expect(result.ok).toBe(true);
    const missing = applyCommand(makeDoc(), {
      kind: "element.patch",
      sceneId: "s1",
      elementId: "nope",
      path: "timing.start",
      value: 100,
    });
    expect(missing.ok).toBe(false);
    if (missing.ok) return;
    expect(missing.error.kind).toBe("NOT_FOUND");
  });
});

describe("applyCommand · keyframe.move（T26-a）", () => {
  it("平移关键帧成功，其余帧引用不变语义保持", () => {
    const doc = makeDoc();
    const result = applyCommand(doc, {
      kind: "keyframe.move",
      sceneId: "s1",
      elementId: "t1",
      property: "x",
      fromMs: 1000,
      toMs: 1500,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const track = scene0(result.doc).animations[0];
    if (track === undefined) return;
    expect(track.keyframes.map((frame) => frame.t)).toEqual([0, 1500, 2000]);
    expect(track.keyframes[1]?.value).toBe(0.5);
  });

  it("目标时间已有关键帧 → VALIDATION，不合并不覆盖", () => {
    const result = applyCommand(makeDoc(), {
      kind: "keyframe.move",
      sceneId: "s1",
      elementId: "t1",
      property: "x",
      fromMs: 1000,
      toMs: 2000,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe("VALIDATION");
  });

  it("平移后破坏严格递增 → VALIDATION", () => {
    const result = applyCommand(makeDoc(), {
      kind: "keyframe.move",
      sceneId: "s1",
      elementId: "t1",
      property: "x",
      fromMs: 2000,
      toMs: 500,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.message).toContain("递增");
  });
});

describe("未实现命令与撤销一致", () => {
  it("element.patch 逆后再 apply，文档回到原状", () => {
    const doc = makeDoc();
    const command = patch("timing.duration", 2000);
    const applied = applyCommand(doc, command);
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    const inverse = invertCommand(doc, command);
    expect(inverse).not.toBeNull();
    if (inverse === null) return;
    const single = Array.isArray(inverse) ? inverse[0] : (inverse as DocCommand);
    if (single === undefined) return;
    const reverted = applyCommand(applied.doc, single);
    expect(reverted.ok).toBe(true);
    if (!reverted.ok) return;
    expect(reverted.doc).toEqual(doc);
  });

  it("keyframe.move 逆后再 apply，文档回到原状", () => {
    const doc = makeDoc();
    const command: DocCommand = {
      kind: "keyframe.move",
      sceneId: "s1",
      elementId: "t1",
      property: "x",
      fromMs: 1000,
      toMs: 1500,
    };
    const applied = applyCommand(doc, command);
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    const inverse = invertCommand(doc, command);
    expect(inverse).not.toBeNull();
    if (inverse === null) return;
    const single = Array.isArray(inverse) ? inverse[0] : (inverse as DocCommand);
    if (single === undefined) return;
    const reverted = applyCommand(applied.doc, single);
    expect(reverted.ok).toBe(true);
    if (!reverted.ok) return;
    expect(reverted.doc).toEqual(doc);
  });
});

function makeDocThreeScenes(): Doc {
  const raw = {
    version: 1,
    id: "doc-t26b1",
    title: "T26-b1 fixture",
    canvas: { width: 1920, height: 1080, background: "#FFFFFF" },
    scenes: [
      { id: "s1", name: "S1", duration: 1000, elements: [], audio: [], animations: [] },
      { id: "s2", name: "S2", duration: 1000, elements: [], audio: [], animations: [] },
      { id: "s3", name: "S3", duration: 1000, elements: [], audio: [], animations: [] },
    ],
  };
  const result = safeParseDoc(raw);
  if (!result.success) throw new Error("fixture 不合法：" + JSON.stringify(result.error.issues));
  return result.data;
}

function makeDocStacked(): Doc {
  const raw = {
    version: 1,
    id: "doc-t26b1-stack",
    title: "T26-b1 层级 fixture",
    canvas: { width: 1920, height: 1080, background: "#FFFFFF" },
    scenes: [
      {
        id: "s1",
        name: "S1",
        duration: 1000,
        elements: ["a", "b", "c"].map((id) => ({
          id,
          type: "shape",
          shape: "rect",
          transform: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 },
          timing: { start: 0, duration: 1000 },
        })),
        audio: [],
        animations: [],
      },
    ],
  };
  const result = safeParseDoc(raw);
  if (!result.success) throw new Error("fixture 不合法：" + JSON.stringify(result.error.issues));
  return result.data;
}

function sceneIds(doc: Doc): string[] {
  return doc.scenes.map((item) => item.id);
}

function elementIds(doc: Doc): string[] {
  const scene = doc.scenes[0];
  if (scene === undefined) throw new Error("fixture 无场景");
  return scene.elements.map((item) => item.id);
}

describe("applyCommand · scene.move（T26-b1）", () => {
  it("s1 → 末位：顺序变成 s2,s3,s1，原 doc 不变", () => {
    const doc = makeDocThreeScenes();
    const result = applyCommand(doc, { kind: "scene.move", sceneId: "s1", toIndex: 2 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(sceneIds(result.doc)).toEqual(["s2", "s3", "s1"]);
    expect(sceneIds(doc)).toEqual(["s1", "s2", "s3"]);
  });

  it("target 下标越界 → VALIDATION", () => {
    const doc = makeDocThreeScenes();
    const result = applyCommand(doc, { kind: "scene.move", sceneId: "s1", toIndex: 3 });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe("VALIDATION");
  });

  it("场景不存在 → NOT_FOUND", () => {
    const doc = makeDocThreeScenes();
    const result = applyCommand(doc, { kind: "scene.move", sceneId: "nope", toIndex: 0 });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe("NOT_FOUND");
  });

  it("原地移动 → VALIDATION（不静默吞）", () => {
    const doc = makeDocThreeScenes();
    const result = applyCommand(doc, { kind: "scene.move", sceneId: "s1", toIndex: 0 });
    expect(result.ok).toBe(false);
  });

  it("逆命令回到原序", () => {
    const doc = makeDocThreeScenes();
    const command: DocCommand = { kind: "scene.move", sceneId: "s1", toIndex: 2 };
    const moved = applyCommand(doc, command);
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    const inverse = invertCommand(doc, command);
    expect(inverse).not.toBeNull();
    if (inverse === null || !("kind" in inverse)) throw new Error("scene.move 逆应为单条");
    const back = applyCommand(moved.doc, inverse);
    expect(back.ok).toBe(true);
    if (!back.ok) return;
    expect(sceneIds(back.doc)).toEqual(["s1", "s2", "s3"]);
  });
});

describe("applyCommand · element.reorder（T26-b1）", () => {
  it("a → 末位：数组顺序变 b,c,a，且 zIndex 归一为 0,1,2", () => {
    const doc = makeDocStacked();
    const result = applyCommand(doc, { kind: "element.reorder", sceneId: "s1", elementId: "a", toIndex: 2 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(elementIds(result.doc)).toEqual(["b", "c", "a"]);
    const zIndexes = result.doc.scenes[0]?.elements.map((item) => item.zIndex);
    expect(zIndexes).toEqual([0, 1, 2]);
  });

  it("target 下标越界 → VALIDATION", () => {
    const doc = makeDocStacked();
    const result = applyCommand(doc, { kind: "element.reorder", sceneId: "s1", elementId: "a", toIndex: 3 });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe("VALIDATION");
  });

  it("元素不存在 → NOT_FOUND", () => {
    const doc = makeDocStacked();
    const result = applyCommand(doc, { kind: "element.reorder", sceneId: "s1", elementId: "zz", toIndex: 0 });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe("NOT_FOUND");
  });

  it("逆命令回到原序（zIndex 字面值归一为已知差异）", () => {
    const doc = makeDocStacked();
    const command: DocCommand = { kind: "element.reorder", sceneId: "s1", elementId: "a", toIndex: 2 };
    const moved = applyCommand(doc, command);
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    const inverse = invertCommand(doc, command);
    if (inverse === null || !("kind" in inverse)) throw new Error("element.reorder 逆应为单条");
    const back = applyCommand(moved.doc, inverse);
    expect(back.ok).toBe(true);
    if (!back.ok) return;
    expect(elementIds(back.doc)).toEqual(["a", "b", "c"]);
  });
});

function track0(doc: Doc) {
  const track = scene0(doc).animations[0];
  if (track === undefined) throw new Error("fixture 无动画轨");
  return track;
}

function frameTimes(doc: Doc): number[] {
  return track0(doc).keyframes.map((frame) => frame.t);
}

function frameValue(doc: Doc, atMs: number): number | undefined {
  return track0(doc).keyframes.find((frame) => frame.t === atMs)?.value;
}

describe("applyCommand · keyframe.add / remove / setValue（T27）", () => {
  it("add 在中间插入：时间仍严格递增，原 doc 不变", () => {
    const doc = makeDoc();
    const result = applyCommand(doc, {
      kind: "keyframe.add",
      sceneId: "s1",
      elementId: "t1",
      property: "x",
      atMs: 500,
      value: 0.42,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(frameTimes(result.doc)).toEqual([0, 500, 1000, 2000]);
    expect(frameValue(result.doc, 500)).toBe(0.42);
    expect(frameTimes(doc)).toEqual([0, 1000, 2000]);
  });

  it("add 到已有关键帧时间 → VALIDATION", () => {
    const doc = makeDoc();
    const result = applyCommand(doc, {
      kind: "keyframe.add",
      sceneId: "s1",
      elementId: "t1",
      property: "x",
      atMs: 1000,
      value: 0.9,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe("VALIDATION");
  });

  it("add 到不存在的动画轨 → NOT_FOUND（提示先 animation.add）", () => {
    const doc = makeDoc();
    const result = applyCommand(doc, {
      kind: "keyframe.add",
      sceneId: "s1",
      elementId: "t1",
      property: "opacity",
      atMs: 500,
      value: 0.5,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe("NOT_FOUND");
    expect(result.error.message).toContain("animation.add");
  });

  it("add 的逆是 remove：跑完回到原状", () => {
    const doc = makeDoc();
    const command: DocCommand = {
      kind: "keyframe.add",
      sceneId: "s1",
      elementId: "t1",
      property: "x",
      atMs: 500,
      value: 0.42,
    };
    const added = applyCommand(doc, command);
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    const inverse = invertCommand(doc, command);
    if (inverse === null || !("kind" in inverse)) throw new Error("keyframe.add 逆应为单条");
    expect(inverse.kind).toBe("keyframe.remove");
    const back = applyCommand(added.doc, inverse);
    expect(back.ok).toBe(true);
    if (!back.ok) return;
    expect(frameTimes(back.doc)).toEqual([0, 1000, 2000]);
  });

  it("remove 删中间一帧：剩 2 帧仍合法", () => {
    const doc = makeDoc();
    const result = applyCommand(doc, {
      kind: "keyframe.remove",
      sceneId: "s1",
      elementId: "t1",
      property: "x",
      atMs: 1000,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(frameTimes(result.doc)).toEqual([0, 2000]);
  });

  it("remove 删到只剩 1 帧 → VALIDATION（轨道至少 2 帧）", () => {
    const doc = makeDoc();
    const first = applyCommand(doc, {
      kind: "keyframe.remove",
      sceneId: "s1",
      elementId: "t1",
      property: "x",
      atMs: 1000,
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const second = applyCommand(first.doc, {
      kind: "keyframe.remove",
      sceneId: "s1",
      elementId: "t1",
      property: "x",
      atMs: 0,
    });
    expect(second.ok).toBe(false);
    if (second.ok) return;
    expect(second.error.kind).toBe("VALIDATION");
    expect(second.error.message).toContain("至少 2 帧");
  });

  it("remove 不存在的时间 → NOT_FOUND", () => {
    const doc = makeDoc();
    const result = applyCommand(doc, {
      kind: "keyframe.remove",
      sceneId: "s1",
      elementId: "t1",
      property: "x",
      atMs: 999,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe("NOT_FOUND");
  });

  it("remove 的逆取原值：恢复时间与原 value", () => {
    const doc = makeDoc();
    const command: DocCommand = {
      kind: "keyframe.remove",
      sceneId: "s1",
      elementId: "t1",
      property: "x",
      atMs: 1000,
    };
    const removed = applyCommand(doc, command);
    expect(removed.ok).toBe(true);
    if (!removed.ok) return;
    const inverse = invertCommand(doc, command);
    if (inverse === null || !("kind" in inverse)) throw new Error("keyframe.remove 逆应为单条");
    expect(inverse.kind).toBe("keyframe.add");
    if (inverse.kind !== "keyframe.add") return;
    expect(inverse.value).toBe(0.5);
    const back = applyCommand(removed.doc, inverse);
    expect(back.ok).toBe(true);
    if (!back.ok) return;
    expect(frameTimes(back.doc)).toEqual([0, 1000, 2000]);
    expect(frameValue(back.doc, 1000)).toBe(0.5);
  });

  it("setValue 改值，逆回原值", () => {
    const doc = makeDoc();
    const command: DocCommand = {
      kind: "keyframe.setValue",
      sceneId: "s1",
      elementId: "t1",
      property: "x",
      atMs: 1000,
      value: 0.9,
    };
    const changed = applyCommand(doc, command);
    expect(changed.ok).toBe(true);
    if (!changed.ok) return;
    expect(frameValue(changed.doc, 1000)).toBe(0.9);
    const inverse = invertCommand(doc, command);
    if (inverse === null || !("kind" in inverse)) throw new Error("setValue 逆应为单条");
    const back = applyCommand(changed.doc, inverse);
    expect(back.ok).toBe(true);
    if (!back.ok) return;
    expect(frameValue(back.doc, 1000)).toBe(0.5);
  });
});

describe("applyCommand · scene.trim（T26-b2）", () => {
  const cmd = (durationMs: number) =>
    ({ kind: "scene.trim", sceneId: "s1", durationMs }) as const;

  const withCue = (loop: boolean) => {
    const doc = makeDoc();
    doc.scenes[0]!.audio.push({
      id: "cue-1",
      src: "http://localhost:5174/demo-audio.wav",
      start: 0,
      duration: 1000,
      volume: 1,
      loop,
      fadeIn: 0,
      fadeOut: 0,
    });
    return doc;
  };

  it("加长场景只改 duration，元素不动", () => {
    const result = applyCommand(makeDoc(), cmd(6000));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(scene0(result.doc).duration).toBe(6000);
    expect(scene0(result.doc).elements[0]?.timing).toEqual({ start: 0, duration: 3000 });
  });

  it("缩短场景把越尾元素的 duration 钳到新时长", () => {
    const result = applyCommand(makeDoc(), cmd(2000));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(scene0(result.doc).duration).toBe(2000);
    expect(scene0(result.doc).elements[0]?.timing).toEqual({ start: 0, duration: 2000 });
  });

  it("元素起点在新时长之外 → VALIDATION", () => {
    const doc = makeDoc();
    doc.scenes[0]!.elements[0]!.timing = { start: 2500, duration: 400 };
    const result = applyCommand(doc, cmd(2000));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe("VALIDATION");
    expect(result.error.message).toContain("t1");
  });

  it("非循环音频越界 → VALIDATION（钳了无命令可恢复）", () => {
    const result = applyCommand(withCue(false), cmd(800));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.message).toContain("cue-1");
  });

  it("loop 音频越界不拦，duration 原样保留", () => {
    const result = applyCommand(withCue(true), cmd(800));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(scene0(result.doc).audio[0]?.duration).toBe(1000);
  });

  it("时长低于下限 → VALIDATION", () => {
    const result = applyCommand(makeDoc(), cmd(50));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.message).toContain("100");
  });

  it("缩短的逆是命令数组，依序跑完回到原状", () => {
    const before = makeDoc();
    const command = cmd(2000);
    const result = applyCommand(before, command);
    if (!result.ok) throw new Error("前置失败");
    const inverse = invertCommand(before, command);
    expect(inverse).not.toBeNull();
    if (inverse === null) return;
    expect("kind" in inverse).toBe(false);
    if ("kind" in inverse) return;
    expect(inverse).toHaveLength(2);
    let cur = result.doc;
    for (const item of inverse) {
      const step = applyCommand(cur, item);
      expect(step.ok).toBe(true);
      if (step.ok) cur = step.doc;
    }
    expect(scene0(cur).duration).toBe(5000);
    expect(cur.scenes[0]?.elements[0]?.timing.duration).toBe(3000);
  });

  it("加长的逆是单条 scene.trim 回原时长", () => {
    const inverse = invertCommand(makeDoc(), cmd(6000));
    expect(inverse).not.toBeNull();
    if (inverse === null || !("kind" in inverse)) return;
    expect(inverse.kind).toBe("scene.trim");
    if (inverse.kind !== "scene.trim") return;
    expect(inverse.durationMs).toBe(5000);
  });
});

describe("applyCommand · scene.split（T26-b3）", () => {
  const splitCmd = (atLocalMs: number, newSceneId = "s1-b") =>
    ({ kind: "scene.split", sceneId: "s1", newSceneId, atLocalMs }) as const;

  const splitReady = () => {
    const doc = makeDoc();
    const scene = doc.scenes[0]!;
    const base = scene.elements[0]!;
    scene.elements[0]!.timing = { start: 0, duration: 1000 };
    scene.elements.push({ ...base, id: "t2", timing: { start: 1500, duration: 1000 } });
    return doc;
  };

  const pushCue = (doc: ReturnType<typeof makeDoc>, start: number, duration: number, loop = false) => {
    doc.scenes[0]!.audio.push({
      id: "cue-1",
      src: "http://localhost:5174/demo-audio.wav",
      start,
      duration,
      volume: 1,
      loop,
      fadeIn: 0,
      fadeOut: 0,
    });
    return doc;
  };

  it("元素骑跨切点 → VALIDATION 并点名元素", () => {
    const result = applyCommand(makeDoc(), splitCmd(2000));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.message).toContain("t1");
  });

  it("切在 1000：左段留 t1 与其动画轨，右段拿 t2 且 start 归零", () => {
    const result = applyCommand(splitReady(), splitCmd(1000));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const left = result.doc.scenes[0];
    const right = result.doc.scenes[1];
    expect(result.doc.scenes).toHaveLength(2);
    expect(left?.duration).toBe(1000);
    expect(left?.elements.map((item) => item.id)).toEqual(["t1"]);
    expect(left?.animations).toHaveLength(1);
    expect(right?.id).toBe("s1-b");
    expect(right?.duration).toBe(4000);
    expect(right?.elements.map((item) => item.id)).toEqual(["t2"]);
    expect(right?.elements[0]?.timing.start).toBe(500);
    expect(right?.animations).toHaveLength(0);
  });

  it("两段时长之和等于原时长", () => {
    const result = applyCommand(splitReady(), splitCmd(1000));
    if (!result.ok) throw new Error("前置失败");
    const left = result.doc.scenes[0];
    const right = result.doc.scenes[1];
    expect((left?.duration ?? 0) + (right?.duration ?? 0)).toBe(5000);
  });

  it("切点低于下限 → VALIDATION", () => {
    const result = applyCommand(splitReady(), splitCmd(50));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.message).toContain("100");
  });

  it("新场景 id 已被占用 → VALIDATION", () => {
    const doc = splitReady();
    doc.scenes.push({ ...scene0(doc), id: "s9" });
    const result = applyCommand(doc, splitCmd(1000, "s9"));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.message).toContain("s9");
  });

  it("loop 音频一律拒绝", () => {
    const result = applyCommand(pushCue(splitReady(), 0, 1000, true), splitCmd(1000));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.message).toContain("cue-1");
  });

  it("非 loop 音频随切点右移，start 归零", () => {
    const result = applyCommand(pushCue(splitReady(), 1200, 500), splitCmd(1000));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.doc.scenes[1]?.audio[0]?.start).toBe(200);
    expect(result.doc.scenes[1]?.audio[0]?.duration).toBe(500);
    expect(result.doc.scenes[0]?.audio).toHaveLength(0);
  });

  it("逆是三条序列，跑完回到单场景原状", () => {
    const before = splitReady();
    const command = splitCmd(1000);
    const result = applyCommand(before, command);
    if (!result.ok) throw new Error("前置失败");
    const inverse = invertCommand(before, command);
    expect(inverse).not.toBeNull();
    if (inverse === null) return;
    expect("kind" in inverse).toBe(false);
    if ("kind" in inverse) return;
    expect(inverse).toHaveLength(3);
    let cur = result.doc;
    for (const item of inverse) {
      const step = applyCommand(cur, item);
      expect(step.ok).toBe(true);
      if (step.ok) cur = step.doc;
    }
    expect(cur.scenes).toHaveLength(1);
    expect(cur.scenes[0]?.id).toBe("s1");
    expect(cur.scenes[0]?.duration).toBe(5000);
    expect(cur.scenes[0]?.elements.map((item) => item.timing.start)).toEqual([0, 1500]);
  });
});

describe("applyCommand · scene.add / scene.remove（T26-b3 附属）", () => {
  it("scene.add 在指定位置插入，逆是移除", () => {
    const before = makeDoc();
    const command = { kind: "scene.add", index: 1, scene: { ...scene0(before), id: "s9" } } as const;
    const result = applyCommand(before, command);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.doc.scenes).toHaveLength(2);
    expect(result.doc.scenes[1]?.id).toBe("s9");
    const inverse = invertCommand(before, command);
    expect(inverse).not.toBeNull();
    if (inverse === null || !("kind" in inverse)) return;
    expect(inverse.kind).toBe("scene.remove");
    if (inverse.kind !== "scene.remove") return;
    expect(inverse.sceneId).toBe("s9");
  });

  it("scene.add 的 id 冲突与位置越界都拒绝", () => {
    const before = makeDoc();
    const dup = applyCommand(before, { kind: "scene.add", index: 0, scene: scene0(before) } as const);
    expect(dup.ok).toBe(false);
    const out = applyCommand(before, {
      kind: "scene.add",
      index: 9,
      scene: { ...scene0(before), id: "s9" },
    } as const);
    expect(out.ok).toBe(false);
  });

  it("scene.remove 不存在的 id → NOT_FOUND", () => {
    const result = applyCommand(makeDoc(), { kind: "scene.remove", sceneId: "nope" } as const);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe("NOT_FOUND");
  });

  it("scene.remove 的逆是原位 add，跑完恢复原状", () => {
    const before = makeDoc();
    const command = { kind: "scene.remove", sceneId: "s1" } as const;
    const result = applyCommand(before, command);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.doc.scenes).toHaveLength(0);
    const inverse = invertCommand(before, command);
    expect(inverse).not.toBeNull();
    if (inverse === null || !("kind" in inverse)) return;
    expect(inverse.kind).toBe("scene.add");
    if (inverse.kind !== "scene.add") return;
    expect(inverse.index).toBe(0);
    const step = applyCommand(result.doc, inverse);
    expect(step.ok).toBe(true);
    if (!step.ok) return;
    expect(step.doc.scenes).toHaveLength(1);
    expect(step.doc.scenes[0]?.id).toBe("s1");
  });
});

describe("element.transform 补齐（T16-i）", () => {
  const command: ElementTransformCommand = {
    kind: "element.transform",
    sceneId: "s1",
    elementId: "t1",
    transform: { x: 0.2, y: 0.3, w: 0.4, h: 0.25 },
  };

  it("四值落库，未触动画轨引用不变", () => {
    const doc = makeDoc();
    const result = applyCommand(doc, command);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.doc).not.toBe(doc);
    expect(element0(result.doc).transform).toMatchObject({ x: 0.2, y: 0.3, width: 0.4, height: 0.25 });
    expect(result.doc.scenes[0]?.animations).toBe(doc.scenes[0]?.animations);
  });

  it("元素 / 场景不存在返回 NOT_FOUND", () => {
    const doc = makeDoc();
    const noElement = applyCommand(doc, { ...command, elementId: "nope" });
    expect(noElement.ok).toBe(false);
    if (noElement.ok) return;
    expect(noElement.error.kind).toBe("NOT_FOUND");
    const noScene = applyCommand(doc, { ...command, sceneId: "nope" });
    expect(noScene.ok).toBe(false);
    if (noScene.ok) return;
    expect(noScene.error.kind).toBe("NOT_FOUND");
  });

  it("越界与零宽高返回 VALIDATION", () => {
    const doc = makeDoc();
    const outOfRange = applyCommand(doc, { ...command, transform: { x: 1.2, y: 0, w: 0.1, h: 0.1 } });
    expect(outOfRange.ok).toBe(false);
    if (outOfRange.ok) return;
    expect(outOfRange.error.kind).toBe("VALIDATION");
    const zeroWidth = applyCommand(doc, { ...command, transform: { x: 0.1, y: 0.1, w: 0, h: 0.1 } });
    expect(zeroWidth.ok).toBe(false);
    if (zeroWidth.ok) return;
    expect(zeroWidth.error.kind).toBe("VALIDATION");
  });

  it("逆命令回到原 transform", () => {
    const doc = makeDoc();
    const applied = applyCommand(doc, command);
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    const inverse = invertCommand(doc, command);
    expect(inverse).not.toBeNull();
    if (inverse === null) return;
    const single = Array.isArray(inverse) ? inverse[0] : inverse;
    if (single === undefined) return;
    const reverted = applyCommand(applied.doc, single);
    expect(reverted.ok).toBe(true);
    if (!reverted.ok) return;
    expect(reverted.doc).toEqual(doc);
  });
});

describe("T16-l kind 巡检", () => {
  it("全部 kind 都已实现：差集为空、两份清单等长", () => {
    const implemented = IMPLEMENTED_KINDS as readonly string[];
    const missing = COMMAND_KINDS.filter((kind) => !implemented.includes(kind));

    // 27 条全部落地后 default 分支不可达，样本池耗尽——这条用例的终局
    expect(missing).toEqual([]);
    expect(IMPLEMENTED_KINDS).toHaveLength(27);
    expect(COMMAND_KINDS).toHaveLength(27);
    expect(missing.length + IMPLEMENTED_KINDS.length).toBe(COMMAND_KINDS.length);
  });
});

describe("T26-b canvas.set 改画布尺寸", () => {
  it("改宽高：canvas 两值变，场景数组引用不变", () => {
    const doc = makeDoc();
    const result = applyCommand(doc, { kind: "canvas.set", width: 1080, height: 1080 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.doc.canvas).toEqual({ ...doc.canvas, width: 1080, height: 1080 });
    expect(result.doc.scenes).toBe(doc.scenes);
  });

  it("逆命令带回旧尺寸，撤销一步即复原", () => {
    const doc = makeDoc();
    const result = applyCommand(doc, { kind: "canvas.set", width: 1080, height: 1080 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const inverse = invertCommand(doc, { kind: "canvas.set", width: 1080, height: 1080 });
    expect(inverse).toEqual({ kind: "canvas.set", width: 1920, height: 1080 });
    if (inverse === null || !("kind" in inverse)) return;
    const undone = applyCommand(result.doc, inverse);
    expect(undone.ok).toBe(true);
    if (!undone.ok) return;
    expect(undone.doc.canvas).toEqual(doc.canvas);
  });

  it("尺寸没变时原样返回同一个 doc（不产生空提交）", () => {
    const doc = makeDoc();
    const result = applyCommand(doc, { kind: "canvas.set", width: 1920, height: 1080 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.doc).toBe(doc);
  });

  it("非整数宽高被挡在 VALIDATION（中文文案）", () => {
    const result = applyCommand(makeDoc(), { kind: "canvas.set", width: 1080.5, height: 1080 });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe("VALIDATION");
    expect(result.error.message).toContain("整数");
  });

  it("240–7680 之外交给 schema：两条都 VALIDATION 且 doc 不动", () => {
    const doc = makeDoc();
    expect(applyCommand(doc, { kind: "canvas.set", width: 8000, height: 1080 }).ok).toBe(false);
    expect(applyCommand(doc, { kind: "canvas.set", width: 200, height: 200 }).ok).toBe(false);
    expect(doc.canvas.width).toBe(1920);
  });
});

describe("T26-b5 scene.rename 改场景名", () => {
  it("改名：name 变，元素与动画数组引用原样", () => {
    const doc = makeDoc();
    const before = scene0(doc);
    const result = applyCommand(doc, { kind: "scene.rename", sceneId: "s1", name: "开场" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(scene0(result.doc).name).toBe("开场");
    expect(scene0(result.doc).elements).toBe(before.elements);
    expect(scene0(result.doc).animations).toBe(before.animations);
  });

  it("逆命令带回旧名，撤销一步即复原", () => {
    const doc = makeDoc();
    const command = { kind: "scene.rename", sceneId: "s1", name: "开场" } as const;
    const result = applyCommand(doc, command);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const inverse = invertCommand(doc, command);
    expect(inverse).toEqual({ kind: "scene.rename", sceneId: "s1", name: "S1" });
    if (inverse === null || !("kind" in inverse)) return;
    const undone = applyCommand(result.doc, inverse);
    expect(undone.ok).toBe(true);
    if (!undone.ok) return;
    expect(scene0(undone.doc).name).toBe("S1");
  });

  it("名字没变时原样返回同一个 doc（不产生空提交）", () => {
    const doc = makeDoc();
    const result = applyCommand(doc, { kind: "scene.rename", sceneId: "s1", name: "S1" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.doc).toBe(doc);
  });

  it("场景不存在 → NOT_FOUND（不是 VALIDATION）", () => {
    const result = applyCommand(makeDoc(), { kind: "scene.rename", sceneId: "nope", name: "开场" });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe("NOT_FOUND");
    expect(result.error.message).toContain("场景不存在");
  });

  it("全空白名给中文 VALIDATION，121 字交 schema", () => {
    const blank = applyCommand(makeDoc(), { kind: "scene.rename", sceneId: "s1", name: "   " });
    expect(blank.ok).toBe(false);
    if (!blank.ok) expect(blank.error.message).toContain("空白");
    const tooLong = applyCommand(makeDoc(), { kind: "scene.rename", sceneId: "s1", name: "长".repeat(121) });
    expect(tooLong.ok).toBe(false);
  });
});

describe("T26-b6 element.flags 改元素标记", () => {
  it("locked false→true：只换这一位，其余字段结构共享", () => {
    const doc = makeDoc();
    const before = element0(doc);
    const result = applyCommand(doc, { kind: "element.flags", sceneId: "s1", elementId: "t1", locked: true });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(element0(result.doc).locked).toBe(true);
    expect(element0(result.doc).transform).toBe(before.transform);
    expect(element0(result.doc).timing).toBe(before.timing);
  });

  it("逆命令带回旧值，撤销一步即复原", () => {
    const doc = makeDoc();
    const command = { kind: "element.flags", sceneId: "s1", elementId: "t1", locked: true } as const;
    const result = applyCommand(doc, command);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const inverse = invertCommand(doc, command);
    // 夹具里没有 hidden 键，但"缺席"等价于"没隐藏"，所以逆命令明确写 false
    expect(inverse).toEqual({
      kind: "element.flags",
      sceneId: "s1",
      elementId: "t1",
      locked: false,
      hidden: false,
    });
    if (inverse === null || !("kind" in inverse)) return;
    const undone = applyCommand(result.doc, inverse);
    expect(undone.ok).toBe(true);
    if (!undone.ok) return;
    expect(element0(undone.doc).locked).toBe(false);
  });

  it("值没变时原样返回同一个 doc（不产生空提交）", () => {
    const doc = makeDoc();
    const result = applyCommand(doc, { kind: "element.flags", sceneId: "s1", elementId: "t1", locked: false });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.doc).toBe(doc);
  });

  it("场景或元素不存在 → NOT_FOUND", () => {
    const noScene = applyCommand(makeDoc(), { kind: "element.flags", sceneId: "nope", elementId: "t1", locked: true });
    const noElement = applyCommand(makeDoc(), { kind: "element.flags", sceneId: "s1", elementId: "nope", locked: true });
    expect(noScene.ok).toBe(false);
    expect(noElement.ok).toBe(false);
    if (!noElement.ok) {
      expect(noElement.error.kind).toBe("NOT_FOUND");
      expect(noElement.error.message).toContain("元素不存在");
    }
  });

  it("T49：hidden 可改，且不动 locked", () => {
    const result = applyCommand(makeDoc(), {
      kind: "element.flags",
      sceneId: "s1",
      elementId: "t1",
      hidden: true,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(element0(result.doc).hidden).toBe(true);
    expect(element0(result.doc).locked).toBe(element0(makeDoc()).locked);
    const inverse = invertCommand(makeDoc(), {
      kind: "element.flags",
      sceneId: "s1",
      elementId: "t1",
      hidden: true,
    });
    expect(inverse).toMatchObject({ kind: "element.flags", hidden: false });
  });

  it("T49：两个标记可以一次改完", () => {
    const result = applyCommand(makeDoc(), {
      kind: "element.flags",
      sceneId: "s1",
      elementId: "t1",
      locked: true,
      hidden: true,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(element0(result.doc).locked).toBe(true);
    expect(element0(result.doc).hidden).toBe(true);
  });

  it("T49：值没变就不落库（同引用被返回）", () => {
    const doc = makeDoc();
    const hide = applyCommand(doc, {
      kind: "element.flags",
      sceneId: "s1",
      elementId: "t1",
      hidden: true,
    });
    expect(hide.ok).toBe(true);
    if (!hide.ok) return;
    // 再隐藏一次：已隐藏，应当原样返回同一份 doc（不白压一格历史）
    const again = applyCommand(hide.doc, {
      kind: "element.flags",
      sceneId: "s1",
      elementId: "t1",
      hidden: true,
    });
    expect(again.ok).toBe(true);
    if (!again.ok) return;
    expect(again.doc).toBe(hide.doc);
  });

  it("空标记仍然拒绝（否则是条什么都不做的空命令）", () => {
    const empty = applyCommand(makeDoc(), { kind: "element.flags", sceneId: "s1", elementId: "t1" });
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.error.message).toContain("标记");
  });
});

describe("T26-b7 element.add 插入元素", () => {
  const extra = (doc: Doc) => ({ ...element0(doc), id: "t9" });

  it("不传 index 即追加到末尾，zIndex 跟着下标", () => {
    const doc = makeDoc();
    const result = applyCommand(doc, { kind: "element.add", sceneId: "s1", element: extra(doc) });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const elements = scene0(result.doc).elements;
    expect(elements).toHaveLength(2);
    expect(elements[1]?.id).toBe("t9");
    expect(elements[1]?.zIndex).toBe(1);
  });

  it("插到 0：新元素 zIndex 归零，原元素顺移并改 zIndex", () => {
    const doc = makeDoc();
    const result = applyCommand(doc, { kind: "element.add", sceneId: "s1", index: 0, element: { ...extra(doc), zIndex: 5 } });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const elements = scene0(result.doc).elements;
    expect(elements[0]?.id).toBe("t9");
    expect(elements[0]?.zIndex).toBe(0);
    expect(elements[1]?.id).toBe("t1");
    expect(elements[1]?.zIndex).toBe(1);
  });

  it("元素 id 已存在 → VALIDATION", () => {
    const doc = makeDoc();
    const result = applyCommand(doc, { kind: "element.add", sceneId: "s1", element: { ...extra(doc), id: "t1" } });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe("VALIDATION");
    expect(result.error.message).toContain("已存在");
  });

  it("下标越界（-1 与 3，共 1 个元素）→ VALIDATION", () => {
    const doc = makeDoc();
    const low = applyCommand(doc, { kind: "element.add", sceneId: "s1", index: -1, element: extra(doc) });
    const high = applyCommand(doc, { kind: "element.add", sceneId: "s1", index: 3, element: extra(doc) });
    expect(low.ok).toBe(false);
    expect(high.ok).toBe(false);
    if (!high.ok) expect(high.error.message).toContain("越界");
  });

  it("场景不存在 → NOT_FOUND", () => {
    const doc = makeDoc();
    const result = applyCommand(doc, { kind: "element.add", sceneId: "nope", element: extra(doc) });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.kind).toBe("NOT_FOUND");
  });

  it("逆命令是 element.remove 且指向新元素（撤销闭环等下一刀）", () => {
    const doc = makeDoc();
    const command = { kind: "element.add", sceneId: "s1", element: extra(doc) } as const;
    expect(invertCommand(doc, command)).toEqual({ kind: "element.remove", sceneId: "s1", elementId: "t9" });
  });
});

describe("T26-b8 element.remove 删除元素", () => {
  it("删掉唯一元素（带三帧动画轨）→ 空场景仍合法，轨道级联清空", () => {
    const doc = makeDoc();
    const result = applyCommand(doc, { kind: "element.remove", sceneId: "s1", elementId: "t1" });
    expect(result.ok, "不级联删轨会被 superRefine 拒，这里必须 ok").toBe(true);
    if (!result.ok) return;
    expect(scene0(result.doc).elements).toHaveLength(0);
    expect(scene0(result.doc).animations).toHaveLength(0);
  });

  it("删首位后剩余元素 zIndex 重排", () => {
    const doc = makeDoc();
    const added = applyCommand(doc, { kind: "element.add", sceneId: "s1", element: { ...element0(doc), id: "t9" } });
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    const removed = applyCommand(added.doc, { kind: "element.remove", sceneId: "s1", elementId: "t1" });
    expect(removed.ok).toBe(true);
    if (!removed.ok) return;
    const elements = scene0(removed.doc).elements;
    expect(elements).toHaveLength(1);
    expect(elements[0]?.id).toBe("t9");
    expect(elements[0]?.zIndex).toBe(0);
  });

  it("逆命令是数组：element.add 打头，随后每条被删的轨一条 animation.add", () => {
    const doc = makeDoc();
    expect(invertCommand(doc, { kind: "element.remove", sceneId: "s1", elementId: "t1" })).toEqual([
      { kind: "element.add", sceneId: "s1", element: element0(doc), index: 0 },
      {
        kind: "animation.add",
        sceneId: "s1",
        elementId: "t1",
        property: "x",
        keyframes: scene0(doc).animations[0]?.keyframes,
      },
    ]);
  });

  it("逆命令跑通：元素与动画轨都回来了（处置 B，T26-c1）", () => {
    const doc = makeDoc();
    const removed = applyCommand(doc, { kind: "element.remove", sceneId: "s1", elementId: "t1" });
    expect(removed.ok).toBe(true);
    if (!removed.ok) return;
    const inverse = invertCommand(doc, { kind: "element.remove", sceneId: "s1", elementId: "t1" });
    if (inverse === null || "kind" in inverse) return;
    let docAfter = removed.doc;
    for (const step of inverse) {
      const applied = applyCommand(docAfter, step);
      expect(applied.ok, step.kind).toBe(true);
      if (!applied.ok) return;
      docAfter = applied.doc;
    }
    expect(scene0(docAfter).elements.map((item) => item.id)).toEqual(["t1"]);
    expect(scene0(docAfter).animations).toHaveLength(1);
    expect(scene0(docAfter).animations[0]?.keyframes).toEqual(scene0(doc).animations[0]?.keyframes);
  });

  it("元素或场景不存在 → NOT_FOUND", () => {
    const noElement = applyCommand(makeDoc(), { kind: "element.remove", sceneId: "s1", elementId: "nope" });
    const noScene = applyCommand(makeDoc(), { kind: "element.remove", sceneId: "nope", elementId: "t1" });
    expect(noElement.ok).toBe(false);
    expect(noScene.ok).toBe(false);
    if (!noElement.ok) expect(noElement.error.message).toContain("元素不存在");
  });
});

describe("T26-b9 scene.duplicate 复制场景", () => {
  it("副本紧跟原场景之后：内容一致、元素换成新 id", () => {
    const doc = makeDoc();
    const before = scene0(doc);
    const result = applyCommand(doc, { kind: "scene.duplicate", sceneId: "s1", newSceneId: "s1-copy" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.doc.scenes).toHaveLength(2);
    const copy = result.doc.scenes[1];
    expect(copy?.id).toBe("s1-copy");
    expect(copy?.name).toBe(before.name);
    expect(copy?.duration).toBe(before.duration);
    expect(copy?.elements).toHaveLength(1);
    expect(copy?.elements[0]?.id).toBe("s1-copy-0");
    expect(copy?.elements[0]?.transform).toEqual(before.elements[0]?.transform);
  });

  it("动画轨 targetId 重映射到新元素 id（不重映射会被 superRefine 拒）", () => {
    const doc = makeDoc();
    const result = applyCommand(doc, { kind: "scene.duplicate", sceneId: "s1", newSceneId: "s1-copy" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const copy = result.doc.scenes[1];
    expect(copy?.animations).toHaveLength(1);
    expect(copy?.animations[0]?.targetId).toBe("s1-copy-0");
  });

  it("原场景不被改动（引用相等）", () => {
    const doc = makeDoc();
    const result = applyCommand(doc, { kind: "scene.duplicate", sceneId: "s1", newSceneId: "s1-copy" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.doc.scenes[0]).toBe(doc.scenes[0]);
  });

  it("newSceneId 已存在 → VALIDATION", () => {
    const doc = makeDoc();
    const result = applyCommand(doc, { kind: "scene.duplicate", sceneId: "s1", newSceneId: "s1" });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.message).toContain("已存在");
  });

  it("64 字符 newSceneId 截断基座后元素 id 仍 ≤64", () => {
    const doc = makeDoc();
    const long = "L".repeat(64);
    const result = applyCommand(doc, { kind: "scene.duplicate", sceneId: "s1", newSceneId: long });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.doc.scenes[1]?.id).toBe(long);
    expect((result.doc.scenes[1]?.elements[0]?.id ?? "").length).toBeLessThanOrEqual(64);
  });

  it("源场景不存在 → NOT_FOUND", () => {
    const result = applyCommand(makeDoc(), { kind: "scene.duplicate", sceneId: "nope", newSceneId: "x" });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.kind).toBe("NOT_FOUND");
  });

  it("逆命令是 scene.remove，跑通后场景数回到 1 且原场景引用不变", () => {
    const doc = makeDoc();
    const command = { kind: "scene.duplicate", sceneId: "s1", newSceneId: "s1-copy" } as const;
    const result = applyCommand(doc, command);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const inverse = invertCommand(doc, command);
    expect(inverse).toEqual({ kind: "scene.remove", sceneId: "s1-copy" });
    if (inverse === null || !("kind" in inverse)) return;
    const undone = applyCommand(result.doc, inverse);
    expect(undone.ok).toBe(true);
    if (!undone.ok) return;
    expect(undone.doc.scenes).toHaveLength(1);
    expect(undone.doc.scenes[0]).toBe(doc.scenes[0]);
  });
});

describe("T26-c1 animation.add / animation.remove 动画轨增删", () => {
  it("建轨：追加到 animations 末尾，元素与其它轨不动", () => {
    const doc = makeDoc();
    const result = applyCommand(doc, {
      kind: "animation.add",
      sceneId: "s1",
      elementId: "t1",
      property: "y",
      keyframes: [{ t: 0, value: 0, easing: "linear" }, { t: 1000, value: 0.4, easing: "linear" }],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(scene0(result.doc).animations).toHaveLength(2);
    expect(scene0(result.doc).animations[1]?.property).toBe("y");
    expect(scene0(result.doc).animations[1]?.targetId).toBe("t1");
    expect(scene0(result.doc).animations[0]).toBe(scene0(doc).animations[0]);
  });

  it("轨已存在 → VALIDATION（同属性同元素只许一条）", () => {
    const result = applyCommand(makeDoc(), {
      kind: "animation.add",
      sceneId: "s1",
      elementId: "t1",
      property: "x",
      keyframes: [{ t: 0, value: 0, easing: "linear" }, { t: 500, value: 1, easing: "linear" }],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.message).toContain("动画轨已存在");
  });

  it("关键帧少于 2 条 → VALIDATION（schema 的 keyframes.min(2) 前置拦住）", () => {
    const result = applyCommand(makeDoc(), {
      kind: "animation.add",
      sceneId: "s1",
      elementId: "t1",
      property: "y",
      keyframes: [{ t: 0, value: 0, easing: "linear" }],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.message).toContain("至少 2 个关键帧");
  });

  it("元素或场景不存在 → NOT_FOUND", () => {
    const noElement = applyCommand(makeDoc(), {
      kind: "animation.add",
      sceneId: "s1",
      elementId: "nope",
      property: "y",
      keyframes: [{ t: 0, value: 0, easing: "linear" }, { t: 1000, value: 1, easing: "linear" }],
    });
    const noScene = applyCommand(makeDoc(), {
      kind: "animation.add",
      sceneId: "nope",
      elementId: "t1",
      property: "y",
      keyframes: [{ t: 0, value: 0, easing: "linear" }, { t: 1000, value: 1, easing: "linear" }],
    });
    expect(noElement.ok).toBe(false);
    expect(noScene.ok).toBe(false);
    if (!noElement.ok) expect(noElement.error.message).toContain("元素不存在");
  });

  it("删轨：轨消失、其余轨引用不变；不存在 → NOT_FOUND", () => {
    const doc = makeDoc();
    const added = applyCommand(doc, {
      kind: "animation.add",
      sceneId: "s1",
      elementId: "t1",
      property: "y",
      keyframes: [{ t: 0, value: 0, easing: "linear" }, { t: 1000, value: 0.4, easing: "linear" }],
    });
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    const removed = applyCommand(added.doc, { kind: "animation.remove", sceneId: "s1", elementId: "t1", property: "y" });
    expect(removed.ok).toBe(true);
    if (!removed.ok) return;
    expect(scene0(removed.doc).animations).toHaveLength(1);
    expect(scene0(removed.doc).animations[0]).toBe(scene0(doc).animations[0]);

    const missing = applyCommand(doc, { kind: "animation.remove", sceneId: "s1", elementId: "t1", property: "y" });
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.error.message).toContain("动画轨不存在");
  });

  it("逆命令成对闭环：add → remove 回到原样；remove → add 恢复原轨", () => {
    const doc = makeDoc();
    const addCmd = {
      kind: "animation.add",
      sceneId: "s1",
      elementId: "t1",
      property: "y",
      keyframes: [{ t: 0, value: 0, easing: "linear" }, { t: 1000, value: 0.4, easing: "linear" }],
    } as const;
    const added = applyCommand(doc, addCmd);
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    const inverse = invertCommand(doc, addCmd);
    expect(inverse).toEqual({ kind: "animation.remove", sceneId: "s1", elementId: "t1", property: "y" });
    if (inverse === null || !("kind" in inverse)) return;
    const undone = applyCommand(added.doc, inverse);
    expect(undone.ok).toBe(true);
    if (!undone.ok) return;
    expect(scene0(undone.doc).animations).toHaveLength(1);

    const removeCmd = { kind: "animation.remove", sceneId: "s1", elementId: "t1", property: "x" } as const;
    const removed = applyCommand(doc, removeCmd);
    expect(removed.ok).toBe(true);
    if (!removed.ok) return;
    const back = invertCommand(doc, removeCmd);
    if (back === null || !("kind" in back)) return;
    const restored = applyCommand(removed.doc, back);
    expect(restored.ok).toBe(true);
    if (!restored.ok) return;
    expect(scene0(restored.doc).animations).toHaveLength(1);
    expect(scene0(restored.doc).animations[0]?.keyframes).toEqual(scene0(doc).animations[0]?.keyframes);
  });
});
