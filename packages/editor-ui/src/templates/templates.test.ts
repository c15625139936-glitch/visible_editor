/** T43-a 内置模板六套巡检：模板是数据，所以判据全部落在 schema 与 ids 口径上。 */
import { describe, expect, it } from "vitest";
import { LIMITS, parseDoc } from "@repo/schema";
import { ID_MAX_LENGTH, isValidElementId } from "@repo/editor-core";
import { TEMPLATES, TEMPLATE_IDS, newDocFromTemplate, templateById } from "./templates";

describe("T43-a 内置模板六套", () => {
  it("六套都过 parseDoc（不是手抄 JSON）", () => {
    for (const template of TEMPLATES) expect(() => parseDoc(template.doc)).not.toThrow();
  });

  it("六套不多不少，id / doc.id / 名称摘要齐全且唯一", () => {
    expect(TEMPLATES).toHaveLength(6);
    expect(new Set(TEMPLATE_IDS).size).toBe(6);
    expect(new Set(TEMPLATES.map((template) => template.doc.id)).size).toBe(6);
    for (const template of TEMPLATES) {
      expect(template.name.length).toBeGreaterThan(0);
      expect(template.summary.length).toBeGreaterThan(0);
      expect(templateById(template.id)).toBe(template);
    }
  });

  it("场景数与总时长落在 schema 限额内", () => {
    for (const template of TEMPLATES) {
      const { doc } = template;
      expect(doc.scenes.length).toBeGreaterThanOrEqual(1);
      expect(doc.scenes.length).toBeLessThanOrEqual(LIMITS.scenes);
      const total = doc.scenes.reduce((sum, scene) => sum + scene.duration, 0);
      expect(total).toBeGreaterThanOrEqual(LIMITS.minSceneMs);
      expect(total).toBeLessThanOrEqual(LIMITS.maxSceneMs);
      for (const scene of doc.scenes) {
        expect(scene.duration).toBeGreaterThanOrEqual(LIMITS.minSceneMs);
        expect(scene.elements.length).toBeLessThanOrEqual(LIMITS.elementsPerScene);
      }
    }
  });

  it("每套至少一个 text 和一个 shape（新建后画布上必须有东西）", () => {
    for (const template of TEMPLATES) {
      const types = template.doc.scenes.flatMap((scene) => scene.elements.map((element) => element.type));
      expect(types).toContain("text");
      expect(types).toContain("shape");
    }
  });

  it("每套至少一条动画轨：帧数 ≥2、时间严格递增且不越场景、目标元素存在", () => {
    for (const template of TEMPLATES) {
      const pairs = template.doc.scenes.flatMap((scene) =>
        scene.animations.map((track) => ({ scene, track })),
      );
      expect(pairs.length).toBeGreaterThan(0);
      for (const { scene, track } of pairs) {
        expect(track.keyframes.length).toBeGreaterThanOrEqual(2);
        expect(new Set(scene.elements.map((element) => element.id)).has(track.targetId)).toBe(true);
        track.keyframes.forEach((frame, i) => {
          expect(frame.t).toBeLessThanOrEqual(scene.duration);
          const prev = track.keyframes[i - 1];
          if (i > 0 && prev !== undefined) expect(frame.t).toBeGreaterThan(prev.t);
        });
      }
    }
  });

  it("元素 id 合法（字符集 + 长度）且场景内唯一", () => {
    for (const template of TEMPLATES) {
      for (const scene of template.doc.scenes) {
        const ids = scene.elements.map((element) => element.id);
        expect(new Set(ids).size).toBe(ids.length);
        for (const id of ids) {
          expect(isValidElementId(id)).toBe(true);
          expect(id.length).toBeLessThanOrEqual(ID_MAX_LENGTH);
        }
      }
    }
  });

  it("newDocFromTemplate 只换 doc.id，不动元素 id（不重映射是刻意的）", () => {
    const template = templateById("tpl-opening");
    const first = newDocFromTemplate("tpl-opening");
    const second = newDocFromTemplate("tpl-opening");
    expect(first.id).not.toBe(second.id);
    expect(parseDoc(first).id).toBe(first.id);
    const templateIds = template.doc.scenes.flatMap((scene) => scene.elements.map((element) => element.id));
    const newIds = first.scenes.flatMap((scene) => scene.elements.map((element) => element.id));
    expect(newIds).toEqual(templateIds);
  });
});
