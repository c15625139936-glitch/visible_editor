import { describe, expect, it } from "vitest";
import { safeParseDoc } from "@repo/schema";
import type { Doc } from "@repo/schema";
import { audioPatchCommand, audioRemoveCommand, audioTrimStartCommands, moveIntentToCommands } from "./intent-commands";
import type { BlockMoveIntent } from "./interaction";

/** 两个场景：s1 占 0–5000，s2 从 5000 起；s2 里有一个元素、一条音频、一条关键帧轨 */
function makeDoc(): Doc {
  const raw = {
    version: 1,
    id: "doc-t26c",
    title: "T26-c fixture",
    canvas: { width: 1920, height: 1080, background: "#FFFFFF" },
    scenes: [
      { id: "s1", name: "S1", duration: 5000, elements: [], audio: [], animations: [] },
      {
        id: "s2",
        name: "S2",
        duration: 4000,
        elements: [
          {
            id: "t2",
            type: "text",
            text: "hi",
            transform: { x: 0.1, y: 0.1, width: 0.3, height: 0.2 },
            timing: { start: 1000, duration: 2000 },
            style: { fontSize: 32 },
          },
        ],
        audio: [{ id: "cue", src: "https://example.com/a.wav", start: 0, duration: 1000 }],
        animations: [
          {
            targetId: "t2",
            property: "x",
            keyframes: [
              { t: 0, value: 0.1 },
              { t: 800, value: 0.5 },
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

type Over = Partial<BlockMoveIntent> &
  Pick<BlockMoveIntent, "blockId" | "kind" | "sceneId" | "mode" | "startMs" | "durationMs">;

function intent(over: Over): BlockMoveIntent {
  return { snappedToMs: null, ...over };
}

describe("moveIntentToCommands（T26-c）", () => {
  it("元素 move：全局毫秒减场景起点后写 timing.start", () => {
    const mapped = moveIntentToCommands(
      makeDoc(),
      intent({ blockId: "element:t2", kind: "element", sceneId: "s2", elementId: "t2", mode: "move", startMs: 6500, durationMs: 2000 }),
    );
    expect(mapped.ok).toBe(true);
    if (!mapped.ok) return;
    expect(mapped.commands).toHaveLength(1);
    const cmd = mapped.commands[0];
    if (cmd === undefined || cmd.kind !== "element.patch") return;
    expect(cmd.path).toBe("timing.start");
    expect(cmd.value).toBe(1500);
  });

  it("元素 move 原地未动 → 空命令（调用方不 commit）", () => {
    const mapped = moveIntentToCommands(
      makeDoc(),
      intent({ blockId: "element:t2", kind: "element", sceneId: "s2", elementId: "t2", mode: "move", startMs: 6000, durationMs: 2000 }),
    );
    expect(mapped.ok).toBe(true);
    if (!mapped.ok) return;
    expect(mapped.commands).toHaveLength(0);
  });

  it("元素 trim-end：只改 timing.duration", () => {
    const mapped = moveIntentToCommands(
      makeDoc(),
      intent({ blockId: "element:t2", kind: "element", sceneId: "s2", elementId: "t2", mode: "trim-end", startMs: 6000, durationMs: 2500 }),
    );
    expect(mapped.ok).toBe(true);
    if (!mapped.ok) return;
    const cmd = mapped.commands[0];
    if (cmd === undefined || cmd.kind !== "element.patch") return;
    expect(cmd.path).toBe("timing.duration");
    expect(cmd.value).toBe(2500);
  });

  it("元素 trim-start：起点与时长同时变 → 两条命令", () => {
    const mapped = moveIntentToCommands(
      makeDoc(),
      intent({ blockId: "element:t2", kind: "element", sceneId: "s2", elementId: "t2", mode: "trim-start", startMs: 6300, durationMs: 1700 }),
    );
    expect(mapped.ok).toBe(true);
    if (!mapped.ok) return;
    expect(mapped.commands.map((cmd) => (cmd.kind === "element.patch" ? cmd.path : cmd.kind))).toEqual([
      "timing.start",
      "timing.duration",
    ]);
    const first = mapped.commands[0];
    const second = mapped.commands[1];
    if (first === undefined || second === undefined) return;
    if (first.kind !== "element.patch" || second.kind !== "element.patch") return;
    expect(first.value).toBe(1300);
    expect(second.value).toBe(1700);
  });

  it("关键帧 move：fromMs 取文档原值，toMs 连减场景起点与元素起点", () => {
    const mapped = moveIntentToCommands(
      makeDoc(),
      intent({ blockId: "kf:t2:x:1", kind: "keyframe", sceneId: "s2", elementId: "t2", property: "x", keyframeIndex: 1, mode: "move", startMs: 7000, durationMs: 0 }),
    );
    expect(mapped.ok).toBe(true);
    if (!mapped.ok) return;
    const cmd = mapped.commands[0];
    if (cmd === undefined || cmd.kind !== "keyframe.move") return;
    expect(cmd.fromMs).toBe(800);
    expect(cmd.toMs).toBe(1000);
    expect(cmd.property).toBe("x");
  });

  it("音频块 move → audio.move（TML-10b 反转 T26-c 的“不可写”）", () => {
    const mapped = moveIntentToCommands(
      makeDoc(),
      intent({ blockId: "audio:cue", kind: "audio", sceneId: "s2", audioId: "cue", mode: "move", startMs: 5200, durationMs: 1000 }),
    );
    expect(mapped.ok).toBe(true);
    if (!mapped.ok) return;
    // 5200 是作品毫秒，s2 起于 5000 → 场景内 200ms
    expect(mapped.commands).toEqual([{ kind: "audio.move", sceneId: "s2", cueId: "cue", startMs: 200 }]);
  });

  it("场景块拖进 s1 区间 → scene.move 换到 0", () => {
    const mapped = moveIntentToCommands(
      makeDoc(),
      intent({ blockId: "scene:s2", kind: "scene", sceneId: "s2", mode: "move", startMs: 0, durationMs: 4000 }),
    );
    expect(mapped.ok).toBe(true);
    if (!mapped.ok) return;
    expect(mapped.commands).toHaveLength(1);
    const cmd = mapped.commands[0];
    if (cmd === undefined || cmd.kind !== "scene.move") return;
    expect(cmd.sceneId).toBe("s2");
    expect(cmd.toIndex).toBe(0);
  });

  it("场景块中心仍在自己区间 → 空命令（不 commit）", () => {
    const mapped = moveIntentToCommands(
      makeDoc(),
      intent({ blockId: "scene:s2", kind: "scene", sceneId: "s2", mode: "move", startMs: 5000, durationMs: 4000 }),
    );
    expect(mapped.ok).toBe(true);
    if (!mapped.ok) return;
    expect(mapped.commands).toHaveLength(0);
  });

  it("场景块 trim → ok:false（改时长会让元素 timing 越界）", () => {
    const mapped = moveIntentToCommands(
      makeDoc(),
      intent({ blockId: "scene:s2", kind: "scene", sceneId: "s2", mode: "trim-start", startMs: 5500, durationMs: 3500 }),
    );
    expect(mapped.ok).toBe(false);
    if (mapped.ok) return;
    expect(mapped.reason).toContain("场景块");
  });

  it("场景块右缘 trim → 一条 scene.trim", () => {
    const mapped = moveIntentToCommands(
      makeDoc(),
      intent({ blockId: "scene:s2", kind: "scene", sceneId: "s2", mode: "trim-end", startMs: 5000, durationMs: 3500 }),
    );
    expect(mapped.ok).toBe(true);
    if (!mapped.ok) return;
    expect(mapped.commands).toHaveLength(1);
    const cmd = mapped.commands[0];
    if (cmd === undefined || cmd.kind !== "scene.trim") return;
    expect(cmd.sceneId).toBe("s2");
    expect(cmd.durationMs).toBe(3500);
  });

  it("场景块右缘 trim 与原时长相同 → 空命令", () => {
    const mapped = moveIntentToCommands(
      makeDoc(),
      intent({ blockId: "scene:s2", kind: "scene", sceneId: "s2", mode: "trim-end", startMs: 5000, durationMs: 4000 }),
    );
    expect(mapped.ok).toBe(true);
    if (!mapped.ok) return;
    expect(mapped.commands).toHaveLength(0);
  });

  it("拖到总长之后 → 落末位（s1 → 1）", () => {
    const mapped = moveIntentToCommands(
      makeDoc(),
      intent({ blockId: "scene:s1", kind: "scene", sceneId: "s1", mode: "move", startMs: 12000, durationMs: 5000 }),
    );
    expect(mapped.ok).toBe(true);
    if (!mapped.ok) return;
    const cmd = mapped.commands[0];
    if (cmd === undefined || cmd.kind !== "scene.move") return;
    expect(cmd.toIndex).toBe(1);
  });

  it("场景不存在 → ok:false", () => {
    const mapped = moveIntentToCommands(
      makeDoc(),
      intent({ blockId: "element:t2", kind: "element", sceneId: "nope", elementId: "t2", mode: "move", startMs: 6000, durationMs: 2000 }),
    );
    expect(mapped.ok).toBe(false);
  });
});

import { keyframeAddCommand, keyframeRemoveCommand } from "./intent-commands.ts";

/**
 * 以下用例都基于 fixture 的 s2 / t2：场景起点 5000ms，元素 timing 1000..3000，
 * 轨 property=x、帧 t=0(value 0.1) / t=800(value 0.5)。绝对毫秒因此是 6000 起。
 */
function s2Parts() {
  const base = makeDoc();
  const scene = base.scenes.find((item) => item.id === "s2");
  if (scene === undefined) throw new Error("fixture 缺 s2");
  const track = scene.animations[0];
  if (track === undefined) throw new Error("fixture 缺动画轨");
  return { base, scene, track };
}

function withS2(scene: ReturnType<typeof s2Parts>["scene"], animations: typeof scene.animations): ReturnType<typeof s2Parts>["base"] {
  const { base } = s2Parts();
  return { ...base, scenes: base.scenes.map((item) => (item.id === "s2" ? { ...scene, animations } : item)) };
}

describe("keyframeAddCommand", () => {
  it("单轨元素在中间加帧：取前一帧的值，时刻按元素起点换算", () => {
    const { base } = s2Parts();
    const mapped = keyframeAddCommand(base, { sceneId: "s2", elementId: "t2", atMs: 6500 });
    expect(mapped.ok).toBe(true);
    if (!mapped.ok) return;
    const cmd = mapped.commands[0];
    expect(cmd?.kind).toBe("keyframe.add");
    if (cmd?.kind !== "keyframe.add") return;
    expect(cmd.atMs).toBe(500);
    expect(cmd.value).toBe(0.1);
    expect(cmd.property).toBe("x");
  });

  it("超出元素尾部：夹到 timing.duration 末", () => {
    const { base } = s2Parts();
    const mapped = keyframeAddCommand(base, { sceneId: "s2", elementId: "t2", atMs: 9000 });
    expect(mapped.ok).toBe(true);
    if (!mapped.ok) return;
    const cmd = mapped.commands[0];
    if (cmd?.kind !== "keyframe.add") throw new Error("期望 keyframe.add");
    expect(cmd.atMs).toBe(2000);
    expect(cmd.value).toBe(0.5);
  });

  it("该时刻已有关键帧 → 拒绝", () => {
    const { base } = s2Parts();
    const mapped = keyframeAddCommand(base, { sceneId: "s2", elementId: "t2", atMs: 6800 });
    expect(mapped.ok).toBe(false);
    if (mapped.ok) return;
    expect(mapped.reason).toContain("已有关键帧");
  });

  it("首个帧之前没有可参照值 → 拒绝", () => {
    const { scene, track } = s2Parts();
    const shifted = [{ ...track, keyframes: track.keyframes.map((frame, index) => ({ ...frame, t: 500 + index * 400 })) }];
    const doc = withS2(scene, shifted);
    const mapped = keyframeAddCommand(doc, { sceneId: "s2", elementId: "t2", atMs: 6300 });
    expect(mapped.ok).toBe(false);
    if (mapped.ok) return;
    expect(mapped.reason).toContain("没有可参照");
  });

  it("元素有多条动画轨 → 拒绝（多轨共行无法判定属性）", () => {
    const { scene, track } = s2Parts();
    const doc = withS2(scene, [...scene.animations, track]);
    const mapped = keyframeAddCommand(doc, { sceneId: "s2", elementId: "t2", atMs: 6500 });
    expect(mapped.ok).toBe(false);
    if (mapped.ok) return;
    expect(mapped.reason).toContain("动画轨");
  });

  it("元素没有动画轨 → 拒绝", () => {
    const { scene } = s2Parts();
    const doc = withS2(scene, []);
    const mapped = keyframeAddCommand(doc, { sceneId: "s2", elementId: "t2", atMs: 6500 });
    expect(mapped.ok).toBe(false);
    if (mapped.ok) return;
    expect(mapped.reason).toContain("建立轨");
  });
});

describe("keyframeRemoveCommand", () => {
  it("命中中间帧 → keyframe.remove 带原 t", () => {
    const { base } = s2Parts();
    const mapped = keyframeRemoveCommand(base, {
      sceneId: "s2",
      elementId: "t2",
      property: "x",
      atMs: 6800,
    });
    expect(mapped.ok).toBe(true);
    if (!mapped.ok) return;
    const cmd = mapped.commands[0];
    if (cmd?.kind !== "keyframe.remove") throw new Error("期望 keyframe.remove");
    expect(cmd.atMs).toBe(800);
    expect(cmd.property).toBe("x");
  });

  it("只剩一帧 → 拒绝，避免删空动画轨", () => {
    const { scene, track } = s2Parts();
    const doc = withS2(scene, [{ ...track, keyframes: track.keyframes.slice(0, 1) }]);
    const mapped = keyframeRemoveCommand(doc, {
      sceneId: "s2",
      elementId: "t2",
      property: "x",
      atMs: 6000,
    });
    expect(mapped.ok).toBe(false);
    if (mapped.ok) return;
    expect(mapped.reason).toContain("至少保留");
  });

  it("时刻没有关键帧 → 拒绝", () => {
    const { base } = s2Parts();
    const mapped = keyframeRemoveCommand(base, {
      sceneId: "s2",
      elementId: "t2",
      property: "x",
      atMs: 6500,
    });
    expect(mapped.ok).toBe(false);
    if (mapped.ok) return;
    expect(mapped.reason).toContain("没有关键帧");
  });
});

describe("音频条可写回（TML-10b）", () => {
  const cue = { id: "cue", src: "https://example.com/a.wav", start: 0, duration: 1000, volume: 1, loop: false, fadeIn: 0, fadeOut: 0 };

  it("move：全局毫秒减场景起点（s2 从 5000 起）", () => {
    const mapped = moveIntentToCommands(
      makeDoc(),
      intent({ blockId: "audio:cue", kind: "audio", sceneId: "s2", audioId: "cue", mode: "move", startMs: 6500, durationMs: 1000 }),
    );
    expect(mapped.ok).toBe(true);
    if (!mapped.ok) return;
    expect(mapped.commands).toEqual([{ kind: "audio.move", sceneId: "s2", cueId: "cue", startMs: 1500 }]);
  });

  it("move 原地不动时不产命令（避免空历史）", () => {
    const mapped = moveIntentToCommands(
      makeDoc(),
      intent({ blockId: "audio:cue", kind: "audio", sceneId: "s2", audioId: "cue", mode: "move", startMs: 5000, durationMs: 1000 }),
    );
    expect(mapped.ok).toBe(true);
    if (!mapped.ok) return;
    expect(mapped.commands).toHaveLength(0);
  });

  it("trim-end 只改时长", () => {
    const mapped = moveIntentToCommands(
      makeDoc(),
      intent({ blockId: "audio:cue", kind: "audio", sceneId: "s2", audioId: "cue", mode: "trim-end", startMs: 5000, durationMs: 2000 }),
    );
    expect(mapped.ok).toBe(true);
    if (!mapped.ok) return;
    expect(mapped.commands).toEqual([{ kind: "audio.trim", sceneId: "s2", cueId: "cue", durationMs: 2000 }]);
  });

  it("trim-start 向右拖（原 cue 顶满场景）：先 trim 再 move，否则中间态越界", () => {
    // 原 cue 0–4000 顶满场景；拖左缘到 500 / 时长 3500 → move 先行会变成 500+4000 > 4000
    const full = { ...cue, start: 0, duration: 4000 };
    expect(audioTrimStartCommands("s2", full, 4000, 500, 3500)?.map((item) => item.kind)).toEqual([
      "audio.trim",
      "audio.move",
    ]);
    // 不顶满时 move 先行也合法，仍按 move 先行（顺序只由"中间态是否越界"决定）
    expect(audioTrimStartCommands("s2", cue, 4000, 500, 500)?.map((item) => item.kind)).toEqual([
      "audio.move",
      "audio.trim",
    ]);
  });

  it("trim-start 向左拖：先 move 再 trim", () => {
    // 原 cue 1000–2000ms 拉回 0–2000：move 先行（0+1000 ≤ 4000），trim 后 0+2000 也合法
    expect(audioTrimStartCommands("s2", { ...cue, start: 1000 }, 4000, 0, 2000)?.map((i) => i.kind)).toEqual([
      "audio.move",
      "audio.trim",
    ]);
  });

  it("终态越场景末尾：不硬发命令，返回 null 让调用方给中文原因", () => {
    expect(audioTrimStartCommands("s2", cue, 4000, 3500, 1000)).toBeNull();
  });

  it("循环音频不受末尾约束：move 先行即可", () => {
    expect(audioTrimStartCommands("s2", { ...cue, loop: true }, 4000, 3000, 5000)?.map((i) => i.kind)).toEqual([
      "audio.move",
      "audio.trim",
    ]);
  });

  it("意图缺 audioId / cue 不存在 / 起点为负 / 时长为 0 都给中文原因", () => {
    const doc = makeDoc();
    const cases: Array<[Partial<BlockMoveIntent>, string]> = [
      [{ audioId: undefined }, "缺 audioId"],
      [{ audioId: "ghost" }, "音频条不存在"],
      [{ startMs: 4000 }, "起点不能为负"],
      [{ durationMs: 0 }, "时长须 ≥1ms"],
    ];
    for (const [over, expected] of cases) {
      const mapped = moveIntentToCommands(
        doc,
        intent({ blockId: "audio:cue", kind: "audio", sceneId: "s2", audioId: "cue", mode: "move", startMs: 6500, durationMs: 1000, ...over }),
      );
      expect(mapped.ok).toBe(false);
      if (mapped.ok) return;
      expect(mapped.reason).toContain(expected);
    }
  });

  it("右键删除：audioRemoveCommand 出 audio.remove", () => {
    expect(audioRemoveCommand({ sceneId: "s2", audioId: "cue" })).toEqual({
      ok: true,
      commands: [{ kind: "audio.remove", sceneId: "s2", cueId: "cue" }],
    });
    expect(audioRemoveCommand({ sceneId: "s2", audioId: "" }).ok).toBe(false);
  });
});

describe("audioPatchCommand（TML-10b2 右栏）", () => {
  const target = { sceneId: "s2", audioId: "cue" };

  it("四个字段各出一条 audio.patch", () => {
    const doc = makeDoc();
    for (const [path, value] of [["volume", 0.35], ["loop", true], ["fadeIn", 120], ["fadeOut", 400]] as const) {
      const mapped = audioPatchCommand(doc, target, path, value);
      expect(mapped.ok).toBe(true);
      if (!mapped.ok) return;
      expect(mapped.commands).toEqual([{ kind: "audio.patch", sceneId: "s2", cueId: "cue", path, value }]);
    }
  });

  it("与原值相同 → 空命令（不产生空历史）", () => {
    const doc = makeDoc();
    const mapped = audioPatchCommand(doc, target, "volume", 1);
    expect(mapped.ok).toBe(true);
    if (!mapped.ok) return;
    expect(mapped.commands).toHaveLength(0);
  });

  it("右栏不开放 src / start / duration / id", () => {
    const doc = makeDoc();
    for (const path of ["src", "start", "duration", "id"]) {
      const mapped = audioPatchCommand(doc, target, path, 1);
      expect(mapped.ok).toBe(false);
      if (mapped.ok) return;
      expect(mapped.reason).toContain("右栏不开放该字段");
    }
  });

  it("音量越界、淡入超场景时长、类型不对都给中文原因", () => {
    const doc = makeDoc();
    const cases: Array<[string, unknown, string]> = [
      ["volume", 1.5, "音量须在 0–1"],
      ["volume", -0.1, "音量须在 0–1"],
      ["loop", "yes", "循环只能是开 / 关"],
      ["fadeIn", 10.5, "非负整数毫秒"],
      ["fadeOut", 5000, "不能超过场景时长"],
    ];
    for (const [path, value, expected] of cases) {
      const mapped = audioPatchCommand(doc, target, path, value);
      expect(mapped.ok).toBe(false);
      if (mapped.ok) return;
      expect(mapped.reason).toContain(expected);
    }
  });

  it("场景或 cue 不存在 → 中文 NOT_FOUND 口径", () => {
    const doc = makeDoc();
    const noScene = audioPatchCommand(doc, { sceneId: "s9", audioId: "cue" }, "volume", 0.5);
    expect(noScene.ok).toBe(false);
    if (noScene.ok) return;
    expect(noScene.reason).toContain("场景不存在");
    const noCue = audioPatchCommand(doc, { sceneId: "s2", audioId: "ghost" }, "volume", 0.5);
    expect(noCue.ok).toBe(false);
    if (noCue.ok) return;
    expect(noCue.reason).toContain("音频条不存在");
  });
});
