/**
 * `scene.durationMode` 命令（`T-06`）。
 *
 * 四条判据，都断言具体值：
 * ① 切 `auto` 后文档里是真的 `auto`，且 `duration` 不动（时长由 app 层收尾算）；
 * ② 切回 `manual` 时键被真正删掉（不是写成 `"manual"`），老文档与新文档同形；
 * ③ 同值重复写不产生新 doc（否则每次点下拉都多一步历史）；
 * ④ 逆命令：从 auto 撤销回 manual；原本没有该字段时逆命令也是 "manual"。
 */
import { describe, expect, it } from "vitest";
import { safeParseDoc } from "@repo/schema";
import type { Doc } from "@repo/schema";
import { applyCommand, invertCommand } from "./apply";

function makeDoc(): Doc {
  const result = safeParseDoc({
    version: 1,
    id: "doc-duration-mode",
    title: "时长模式",
    canvas: { width: 1920, height: 1080, background: "#FFFFFF" },
    scenes: [{ id: "s1", name: "S1", duration: 5000, elements: [], audio: [], animations: [] }],
  });
  if (!result.success) throw new Error("fixture 不合法");
  return result.data;
}

describe("scene.durationMode", () => {
  it("切到 auto：字段写成 auto，duration 保持 5000 不动", () => {
    const doc = makeDoc();
    const result = applyCommand(doc, { kind: "scene.durationMode", sceneId: "s1", mode: "auto" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.doc.scenes[0]?.durationMode).toBe("auto");
    expect(result.doc.scenes[0]?.duration).toBe(5000);
  });

  it("切回 manual：durationMode 键被删掉", () => {
    const auto = applyCommand(makeDoc(), { kind: "scene.durationMode", sceneId: "s1", mode: "auto" });
    if (!auto.ok) throw new Error("auto 失败");
    const back = applyCommand(auto.doc, { kind: "scene.durationMode", sceneId: "s1", mode: "manual" });
    expect(back.ok).toBe(true);
    if (!back.ok) return;
    expect("durationMode" in (back.doc.scenes[0] ?? {})).toBe(false);
    expect(back.doc.scenes[0]?.duration).toBe(5000);
  });

  it("同值重复写不产生新 doc", () => {
    const auto = applyCommand(makeDoc(), { kind: "scene.durationMode", sceneId: "s1", mode: "auto" });
    if (!auto.ok) throw new Error("auto 失败");
    const again = applyCommand(auto.doc, { kind: "scene.durationMode", sceneId: "s1", mode: "auto" });
    expect(again.ok).toBe(true);
    if (!again.ok) return;
    expect(again.doc).toBe(auto.doc);
  });

  it("逆命令把 auto 还原成切换前的值；原本无字段时逆为 manual 且键被删", () => {
    const doc = makeDoc();
    const command = { kind: "scene.durationMode", sceneId: "s1", mode: "auto" } as const;
    const inverse = invertCommand(doc, command);
    expect(inverse).toEqual({ kind: "scene.durationMode", sceneId: "s1", mode: "manual" });
    const auto = applyCommand(doc, command);
    if (!auto.ok) throw new Error("auto 失败");
    // 逆命令按"命令应用**之前**的文档"算：语义是"把 docAfter 还原成 docBefore"，
    // 所以这里传最初的 doc，而不是 auto.doc（传错了会逆成 auto，空操作）
    const undo = invertCommand(doc, command);
    // `invertCommand` 允许返回命令数组；这条命令的逆是单条，别让类型放宽掩盖回归
    if (undo === null || !("kind" in undo)) throw new Error("逆命令该是单条 DocCommand");
    const back = applyCommand(auto.doc, undo);
    expect(back.ok).toBe(true);
    if (!back.ok) return;
    expect("durationMode" in (back.doc.scenes[0] ?? {})).toBe(false);
  });

  it("场景不存在：NOT_FOUND 并点名", () => {
    const result = applyCommand(makeDoc(), { kind: "scene.durationMode", sceneId: "nope", mode: "auto" });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe("NOT_FOUND");
    expect(result.error.message).toContain("nope");
  });
});
