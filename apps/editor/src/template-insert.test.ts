/** T43-d 插入模板：纯规划 + 真过命令层（不碰 store）。 */
import { describe, expect, it } from "vitest";
import type { Doc } from "@repo/schema";
import { applyCommand } from "@repo/editor-core";
import type { DocCommand } from "@repo/editor-core";
import { templateById } from "@repo/editor-ui";
import { INITIAL_DOC } from "./fixture.ts";
import { planTemplateInsert } from "./template-insert.ts";

function applyAll(doc: Doc, commands: readonly DocCommand[]): Doc {
  let current = doc;
  for (const command of commands) {
    const result = applyCommand(current, command);
    if (!result.ok) throw new Error(`命令失败：${result.error.message}`);
    current = result.doc;
  }
  return current;
}

describe("T43-d planTemplateInsert", () => {
  it("一套单场景模板 = 一条 scene.add：接在末尾，元素 id 原样", () => {
    const plans = planTemplateInsert(INITIAL_DOC, "tpl-outro");
    expect(plans).toHaveLength(1);
    const command = plans[0];
    if (command === undefined || command.kind !== "scene.add") throw new Error("不是 scene.add");
    expect(command.index).toBe(INITIAL_DOC.scenes.length);
    const template = templateById("tpl-outro");
    const scene = template.doc.scenes[0];
    if (scene === undefined) throw new Error("模板没有场景");
    expect(command.scene.id).toBe(scene.id);
    expect(command.scene.elements.map((element) => element.id)).toEqual(
      scene.elements.map((element) => element.id),
    );

    const after = applyAll(INITIAL_DOC, plans);
    expect(after.scenes).toHaveLength(INITIAL_DOC.scenes.length + 1);
  });

  it("倒计时三场景连插两次：第二次的场景 id 全部带 -2，且每次都过得了命令层", () => {
    const first = planTemplateInsert(INITIAL_DOC, "tpl-countdown");
    expect(first).toHaveLength(3);
    const afterFirst = applyAll(INITIAL_DOC, first);
    expect(afterFirst.scenes).toHaveLength(INITIAL_DOC.scenes.length + 3);

    const second = planTemplateInsert(afterFirst, "tpl-countdown");
    const ids = second.map((command) => (command.kind === "scene.add" ? command.scene.id : ""));
    expect(ids).toEqual(["scene-countdown-3-2", "scene-countdown-2-2", "scene-countdown-1-2"]);

    const afterSecond = applyAll(afterFirst, second);
    expect(afterSecond.scenes).toHaveLength(INITIAL_DOC.scenes.length + 6);
    expect(new Set(afterSecond.scenes.map((scene) => scene.id)).size).toBe(afterSecond.scenes.length);
  });
});
