import { describe, expect, it } from "vitest";
import { safeParseDoc } from "@repo/schema";
import type { Doc } from "@repo/schema";
import { moveIntentToCommands } from "./intent-commands";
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

  it("音频块 → ok:false，不硬造命令", () => {
    const mapped = moveIntentToCommands(
      makeDoc(),
      intent({ blockId: "audio:cue", kind: "audio", sceneId: "s2", audioId: "cue", mode: "move", startMs: 5200, durationMs: 1000 }),
    );
    expect(mapped.ok).toBe(false);
    if (mapped.ok) return;
    expect(mapped.reason).toContain("audio");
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
