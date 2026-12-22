/**
 * 场景时长自动模式（`T-06`）的纯计划层。
 *
 * PRD 原文的几件事逐条落成判据：
 * ① "最晚退场"取元素与非循环音频的**最大**结尾，不是第一个、也不是求和；
 * ② "+0.3s 尾白"= 300ms，夹在场景时长合法区间里；
 * ③ 循环音频不参与（它是无限长，算进去会永远顶到上限）；
 * ④ `planAutoDurations` 只给 auto 场景发命令，且已等于目标值时一条不发；
 * ⑤ 手动压短的二次确认只在"真的会裁掉内容"时出现，加长不打扰。
 */
import { describe, expect, it } from "vitest";
import { safeParseDoc } from "@repo/schema";
import type { Doc, Scene } from "@repo/schema";
import { AUTO_TAIL_MS, autoDurationMs, contentEndMs, manualTrimConfirmText, planAutoDurations } from "./scene-duration.ts";

function makeDoc(): Doc {
  const result = safeParseDoc({
    version: 1,
    id: "doc-scene-duration",
    title: "场景时长",
    canvas: { width: 1920, height: 1080, background: "#FFFFFF" },
    scenes: [
      {
        id: "s1",
        name: "自动",
        duration: 5000,
        durationMode: "auto",
        elements: [
          { id: "e1", type: "shape", shape: "rect", transform: { x: 0.1, y: 0.1, width: 0.2, height: 0.2, rotation: 0 }, timing: { start: 0, duration: 1200 } },
          { id: "e2", type: "shape", shape: "rect", transform: { x: 0.4, y: 0.1, width: 0.2, height: 0.2, rotation: 0 }, timing: { start: 800, duration: 1000 } },
        ],
        audio: [],
        animations: [],
      },
      {
        id: "s2",
        name: "手动",
        duration: 5000,
        elements: [
          { id: "e3", type: "shape", shape: "rect", transform: { x: 0.1, y: 0.1, width: 0.2, height: 0.2, rotation: 0 }, timing: { start: 0, duration: 2000 } },
        ],
        audio: [],
        animations: [],
      },
    ],
  });
  if (!result.success) throw new Error("fixture 不合法");
  return result.data;
}

describe("T-06 场景时长自动", () => {
  it("内容最晚退场取最大值：1200 与 1800 里取 1800", () => {
    expect(contentEndMs(makeDoc().scenes[0]!)).toBe(1800);
  });

  it("尾白 300ms：1800 + 300 = 2100", () => {
    expect(AUTO_TAIL_MS).toBe(300);
    expect(autoDurationMs(makeDoc().scenes[0]!)).toBe(2100);
  });

  it("循环音频不参与最晚退场；非循环音频算", () => {
    const scene = makeDoc().scenes[0]!;
    const looped: Scene = {
      ...scene,
      audio: [{ id: "a1", src: "https://a.test/x.mp3", start: 0, duration: 9000, loop: true, volume: 1, fadeIn: 0, fadeOut: 0 }],
    };
    expect(contentEndMs(looped)).toBe(1800);
    const once: Scene = {
      ...scene,
      audio: [{ id: "a2", src: "https://a.test/y.mp3", start: 1000, duration: 4000, loop: false, volume: 1, fadeIn: 0, fadeOut: 0 }],
    };
    expect(contentEndMs(once)).toBe(5000);
    expect(autoDurationMs(once)).toBe(5300);
  });

  it("planAutoDurations：只给 auto 场景一条 scene.trim（2100ms）", () => {
    expect(planAutoDurations(makeDoc())).toEqual([{ kind: "scene.trim", sceneId: "s1", durationMs: 2100 }]);
  });

  it("已经等于目标值 → 一条命令都不发（避免每次编辑多一步历史）", () => {
    const doc = makeDoc();
    const fitted: Doc = {
      ...doc,
      scenes: doc.scenes.map((scene) => (scene.id === "s1" ? { ...scene, duration: 2100 } : scene)),
    };
    expect(planAutoDurations(fitted)).toEqual([]);
  });

  it("手动场景即使内容超时长也不被动时长", () => {
    const doc = makeDoc();
    const scene = doc.scenes[1]!;
    const over: Scene = {
      ...scene,
      elements: [{ ...scene.elements[0]!, timing: { start: 0, duration: 4800 } }],
      duration: 2000,
    };
    const next: Doc = { ...doc, scenes: [doc.scenes[0]!, over] };
    expect(planAutoDurations(next).map((command) => command.kind === "scene.trim" && command.sceneId)).toEqual(["s1"]);
  });

  it("压短到 1000ms：会裁掉两条内容（e1 尾巴、e2 整段之后的部分），文案点名 2 条", () => {
    const text = manualTrimConfirmText(makeDoc().scenes[0]!, 1000);
    expect(text).toContain("1000ms");
    expect(text).toContain("2 条内容");
  });

  it("加长或压到内容之后 → 不需要确认（null）", () => {
    const scene = makeDoc().scenes[0]!;
    expect(manualTrimConfirmText(scene, 6000)).toBeNull();
    expect(manualTrimConfirmText(scene, 1800)).toBeNull();
  });
});
