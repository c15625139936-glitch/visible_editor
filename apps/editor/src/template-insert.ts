/**
 * 把一套模板的场景追加到当前作品（T43-d）。
 *
 * `scene.add` 命令接受**整个 `Scene`**（元素、动画轨、音频条都在里面），所以「插入模板」
 * = N 条命令（N = 模板场景数），一次 `applyDocCommands` = 一次 undo。逐条 `element.add`
 * 会把一次撤销变成十几次，且把「场景」这个编辑单位打散。
 *
 * id 口径（86 §9-2）：新场景天然是空的，模板里的元素 id 原样搬进去不会撞
 * （`Scene.superRefine` 只查场景内重复）；只有**场景 id** 要在目标文档里找空位，
 * 因为 `applySceneAdd` 把场景 id 查重在**全文档**上。
 */
import type { Doc, Scene } from "@repo/schema";
import type { DocCommand } from "@repo/editor-core";
import { uniqueSceneId } from "@repo/editor-core";
import { templateById } from "@repo/editor-ui";
import type { TemplateId } from "@repo/editor-ui";

export function planTemplateInsert(doc: Doc, templateId: TemplateId): readonly DocCommand[] {
  const template = templateById(templateId);
  const plans: DocCommand[] = [];
  let working = doc;
  let index = doc.scenes.length;
  for (const scene of template.doc.scenes) {
    const inserted: Scene = { ...scene, id: uniqueSceneId(working, scene.id) };
    plans.push({ kind: "scene.add", index, scene: inserted });
    working = { ...working, scenes: [...working.scenes, inserted] };
    index += 1;
  }
  return plans;
}
