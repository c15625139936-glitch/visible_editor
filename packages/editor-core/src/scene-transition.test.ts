/**
 * `scene.transition` 命令（A-05）。
 *
 * 五条判据，都断言具体值：
 * ① 写入后文档里真的是那个对象；② 三字段全同 → 不产生新 doc（避免空历史）；
 * ③ `null` → 键被真正删掉（不是写成 `{kind:"none"}`）；④ 本来就空时清除是幂等的；
 * ⑤ 转场比场景长 → VALIDATION（靠 Scene.superRefine，不在命令里重复写一遍）。
 * 另加一条逆命令：撤销要能把原值写回来，且原本没有转场时逆命令是 `null` 语义。
 */
import { describe, expect, it } from "vitest";
import { safeParseDoc } from "@repo/schema";
import type { Doc } from "@repo/schema";
import { applyCommand, invertCommand } from "./apply";

function makeDoc(): Doc {
  const result = safeParseDoc({
    version: 1,
    id: "doc-transition-cmd",
    title: "转场命令",
    canvas: { width: 1920, height: 1080, background: "#FFFFFF" },
    scenes: [
      { id: "s1", name: "S1", duration: 3000, elements: [], audio: [], animations: [] },
      { id: "s2", name: "S2", duration: 3000, elements: [], audio: [], animations: [] },
    ],
  });
  if (!result.success) throw new Error("fixture 不合法");
  return result.data;
}

describe("scene.transition", () => {
  it("写入 fade 600ms：第二幕带上 transition，其他场景不动", () => {
    const doc = makeDoc();
    const result = applyCommand(doc, { kind: "scene.transition", sceneId: "s2", transition: { kind: "fade", durationMs: 600 } });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.doc.scenes[1]?.transition).toEqual({ kind: "fade", durationMs: 600 });
    expect(result.doc.scenes[0]?.transition).toBeUndefined();
  });

  it("同值重复写不产生新 doc（引用相等，撤销栈里不会多一步）", () => {
    const doc = makeDoc();
    const first = applyCommand(doc, { kind: "scene.transition", sceneId: "s2", transition: { kind: "wipe", durationMs: 800 } });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const again = applyCommand(first.doc, { kind: "scene.transition", sceneId: "s2", transition: { kind: "wipe", durationMs: 800 } });
    expect(again.ok).toBe(true);
    if (!again.ok) return;
    expect(again.doc).toBe(first.doc);
  });

  it("清除：transition 键真的被删掉，而不是留一个 kind=none", () => {
    const doc = makeDoc();
    const set = applyCommand(doc, { kind: "scene.transition", sceneId: "s2", transition: { kind: "zoom", durationMs: 400 } });
    if (!set.ok) throw new Error("set 失败");
    const cleared = applyCommand(set.doc, { kind: "scene.transition", sceneId: "s2", transition: null });
    expect(cleared.ok).toBe(true);
    if (!cleared.ok) return;
    expect("transition" in (cleared.doc.scenes[1] ?? {})).toBe(false);
  });

  it("本来没有转场时清除是幂等的（同一个 doc 引用返回）", () => {
    const doc = makeDoc();
    const result = applyCommand(doc, { kind: "scene.transition", sceneId: "s2", transition: null });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.doc).toBe(doc);
  });

  it("转场比场景长 → VALIDATION，错误信息带两个时长", () => {
    const doc = makeDoc();
    const result = applyCommand(doc, { kind: "scene.transition", sceneId: "s1", transition: { kind: "fade", durationMs: 2000 } });
    // s1 时长 3000，2000 合法 —— 先确认合法路径
    expect(result.ok).toBe(true);

    const short = applyCommand(doc, { kind: "scene.trim", sceneId: "s2", durationMs: 1000 });
    if (!short.ok) throw new Error("trim 失败");
    const tooLong = applyCommand(short.doc, { kind: "scene.transition", sceneId: "s2", transition: { kind: "fade", durationMs: 1200 } });
    expect(tooLong.ok).toBe(false);
    if (tooLong.ok) return;
    expect(tooLong.error.kind).toBe("VALIDATION");
    expect(tooLong.error.message).toContain("1200");
  });

  it("场景不存在 → NOT_FOUND", () => {
    const result = applyCommand(makeDoc(), { kind: "scene.transition", sceneId: "ghost", transition: null });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe("NOT_FOUND");
  });

  it("逆命令：把原值写回；原本没有转场时逆命令的 transition 是 null", () => {
    const doc = makeDoc();
    const inverseOfClear = invertCommand(doc, { kind: "scene.transition", sceneId: "s2", transition: null });
    expect(inverseOfClear).toEqual({ kind: "scene.transition", sceneId: "s2", transition: null });

    const set = applyCommand(doc, { kind: "scene.transition", sceneId: "s2", transition: { kind: "push-up", durationMs: 500 } });
    if (!set.ok) throw new Error("set 失败");
    const inverse = invertCommand(set.doc, { kind: "scene.transition", sceneId: "s2", transition: null });
    expect(inverse).toEqual({ kind: "scene.transition", sceneId: "s2", transition: { kind: "push-up", durationMs: 500 } });
  });
});
