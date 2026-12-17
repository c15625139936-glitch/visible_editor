/**
 * `SCN-03` 场景切割的判断层用例（纯函数 + 真过命令层）。
 *
 * 两条证据缺一不可：纯函数保证"拒绝说得清"，过命令层保证"放行的那一条真能执行"
 * ——只测纯函数会漏掉"命令字段名写错、apply 直接 VALIDATION"这种错。
 */
import { describe, expect, it } from "vitest";
import { parseDoc, SCHEMA_VERSION } from "@repo/schema";
import { applyCommand } from "@repo/editor-core";
import type { Doc } from "@repo/schema";
import { planSceneSplit } from "./scene-split.ts";

/** 两条 5s 场景；元素与音频都停在场景开头，不跨中点，便于把切点放在 2500 */
function makeDoc(): Doc {
  return parseDoc({
    version: SCHEMA_VERSION,
    id: "doc-split",
    title: "切割用例",
    canvas: { width: 1280, height: 720 },
    scenes: [
      {
        id: "scene-1",
        name: "封面",
        duration: 5000,
        audio: [],
        elements: [
          {
            id: "t1",
            type: "text",
            text: "第一幕",
            timing: { start: 0, duration: 2000 },
            style: { fontSize: 40, fontFamily: "system-ui", fontWeight: 400, color: "#111111", align: "left", lineHeight: 1.4, letterSpacing: 0 },
            transform: { x: 0.1, y: 0.3, width: 0.5, height: 0.2, rotation: 0 },
          },
        ],
        animations: [],
      },
      {
        id: "scene-2",
        name: "内容",
        duration: 5000,
        audio: [],
        elements: [
          {
            id: "t2",
            type: "text",
            text: "第二幕",
            // 起点 3000 > 切点 2500：整块落在右段，用来验"起点归零"（右段平移 -atLocalMs）
            timing: { start: 3000, duration: 2000 },
            style: { fontSize: 40, fontFamily: "system-ui", fontWeight: 400, color: "#111111", align: "left", lineHeight: 1.4, letterSpacing: 0 },
            transform: { x: 0.1, y: 0.3, width: 0.5, height: 0.2, rotation: 0 },
          },
        ],
        animations: [],
      },
    ],
  });
}

describe("SCN-03 planSceneSplit", () => {
  it("全局播放头换算成本场景局部切点：scene-2 起点 5000 + 2500 → atLocalMs 2500", () => {
    const plan = planSceneSplit({ doc: makeDoc(), sceneId: "scene-2", newSceneId: "scene-2b", playheadMs: 7500 });
    expect(plan).toEqual({
      ok: true,
      command: { kind: "scene.split", sceneId: "scene-2", newSceneId: "scene-2b", atLocalMs: 2500 },
    });
  });

  it("播放头停在别的场景上就拒绝，不把切点夹到边界", () => {
    const plan = planSceneSplit({ doc: makeDoc(), sceneId: "scene-1", newSceneId: "s1b", playheadMs: 7500 });
    expect(plan.ok).toBe(false);
    if (!plan.ok) expect(plan.reason).toContain("播放头不在本场景内");
  });

  it("播放头正好在场景开头拒绝（那等于切出一个空场景）", () => {
    const plan = planSceneSplit({ doc: makeDoc(), sceneId: "scene-1", newSceneId: "s1b", playheadMs: 0 });
    expect(plan.ok).toBe(false);
  });

  it("两段都不足 minSceneMs 时点名是哪一头不够，并给出方向", () => {
    const tooFront = planSceneSplit({ doc: makeDoc(), sceneId: "scene-1", newSceneId: "s1b", playheadMs: 50 });
    const tooTail = planSceneSplit({ doc: makeDoc(), sceneId: "scene-1", newSceneId: "s1b", playheadMs: 4950 });
    expect(tooFront.ok).toBe(false);
    expect(tooTail.ok).toBe(false);
    if (!tooFront.ok) expect(tooFront.reason).toContain("往后拖");
    if (!tooTail.ok) expect(tooTail.reason).toContain("往前拖");
  });

  it("新场景 id 与源相同、或已存在，都在计划层拒绝", () => {
    const same = planSceneSplit({ doc: makeDoc(), sceneId: "scene-1", newSceneId: "scene-1", playheadMs: 2500 });
    const dup = planSceneSplit({ doc: makeDoc(), sceneId: "scene-1", newSceneId: "scene-2", playheadMs: 2500 });
    expect(same.ok).toBe(false);
    expect(dup.ok).toBe(false);
    if (!dup.ok) expect(dup.reason).toContain("已存在");
  });

  it("放行的那一条真能过命令层：两段时长 2500/2500，左段留下早元素、右段元素起点归零", () => {
    const before = makeDoc();
    const plan = planSceneSplit({ doc: before, sceneId: "scene-2", newSceneId: "scene-2b", playheadMs: 7500 });
    if (!plan.ok) throw new Error("计划应当通过");
    const result = applyCommand(before, plan.command);
    if (!result.ok) throw new Error(`命令失败：${result.error.message}`);
    const scenes = result.doc.scenes;
    expect(scenes.map((scene) => scene.id)).toEqual(["scene-1", "scene-2", "scene-2b"]);
    expect(scenes[1]?.duration).toBe(2500);
    expect(scenes[2]?.duration).toBe(2500);
    // 切点 2500 之前没有元素 → 左段空
    expect(scenes[1]?.elements).toEqual([]);
    // 右段元素整块平移 -2500
    const moved = scenes[2]?.elements.find((element) => element.id === "t2");
    expect(moved?.timing.start).toBe(500);
  });
});
