/**
 * fixtures 自检（T13）。三条纪律：
 * - 每个档位断言"能被 parse 接受"且关键字段值正确（样本本身不能是假的）；
 * - 越界样本只能被 `safeParseDoc` 拒，且 issue 落在对应数组路径；
 * - 不做计时断言（解析耗时会随机器抖动），只钉结构与规模。
 */
import { describe, expect, it } from "vitest";

import { LIMITS, SCHEMA_VERSION } from "./constants";
import {
  boundaryDoc,
  boundaryMaxDoc,
  minimalDoc,
  overLimitDoc,
  richDoc,
  stressDoc,
} from "./fixtures";
import { safeParseDoc } from "./parse";

function elementCount(doc: ReturnType<typeof minimalDoc>): number {
  return doc.scenes.reduce((sum, scene) => sum + scene.elements.length, 0);
}

describe("minimalDoc", () => {
  it("1 场景 1 元素，场景时长取下界，默认值被填充", () => {
    const doc = minimalDoc();
    expect(doc.version).toBe(SCHEMA_VERSION);
    expect(doc.scenes).toHaveLength(1);
    expect(doc.scenes[0]?.duration).toBe(LIMITS.minSceneMs);
    expect(elementCount(doc)).toBe(1);
    const element = doc.scenes[0]?.elements[0];
    // schema 默认值生效证据：只看必填字段，解析后应有 opacity / zIndex / locked
    expect(element?.opacity).toBe(1);
    expect(element?.zIndex).toBe(0);
    expect(element?.locked).toBe(false);
  });
});

describe("richDoc", () => {
  it("四类元素齐全，音频与动画各一条", () => {
    const doc = richDoc();
    expect(doc.scenes).toHaveLength(2);
    const types = doc.scenes.flatMap((scene) => scene.elements.map((element) => element.type));
    expect(new Set(types)).toEqual(new Set(["text", "shape", "image", "video"]));
    expect(doc.scenes[0]?.audio).toHaveLength(1);
    expect(doc.scenes[0]?.animations).toHaveLength(1);
    expect(doc.scenes[0]?.animations[0]?.targetId).toBe("e-text");
  });
});

describe("boundaryDoc / boundaryMaxDoc", () => {
  it("下界：画布 240、帧率 12、元素 0.001 尺寸与 fontSize 8 都接受", () => {
    const doc = boundaryDoc();
    expect(doc.canvas.width).toBe(LIMITS.canvasMin);
    expect(doc.canvas.fps).toBe(LIMITS.fpsMin);
    expect(doc.scenes[0]?.duration).toBe(LIMITS.minSceneMs);
    const text = doc.scenes[0]?.elements[0];
    expect(text?.transform.width).toBe(0.001);
    if (text === undefined || text.type !== "text") throw new Error("下界样本第 1 个元素应为 text");
    expect(text.style.fontSize).toBe(8);
  });

  it("上界：画布 7680、帧率 60、场景 3600000ms 都接受", () => {
    const doc = boundaryMaxDoc();
    expect(doc.canvas.width).toBe(LIMITS.canvasMax);
    expect(doc.canvas.fps).toBe(LIMITS.fpsMax);
    expect(doc.scenes[0]?.duration).toBe(LIMITS.maxSceneMs);
  });
});

describe("stressDoc", () => {
  it("按规模生成，元素 id 在文档内唯一", () => {
    const doc = stressDoc({ scenes: 3, elementsPerScene: 10 });
    expect(doc.scenes).toHaveLength(3);
    expect(elementCount(doc)).toBe(30);
    const ids = doc.scenes.flatMap((scene) => scene.elements.map((element) => element.id));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("单场景取满 elementsPerScene 仍是合法文档", () => {
    const doc = stressDoc({ scenes: 1, elementsPerScene: LIMITS.elementsPerScene });
    expect(elementCount(doc)).toBe(LIMITS.elementsPerScene);
  });

  it("压测规模 20×200 = 4000 元素可解析", () => {
    const doc = stressDoc({ scenes: 20, elementsPerScene: 200 });
    expect(elementCount(doc)).toBe(4000);
  });

  it("越界规模抛 TypeError，且不产生任何 zod issue 噪音", () => {
    expect(() => stressDoc({ scenes: LIMITS.scenes + 1, elementsPerScene: 1 })).toThrow(TypeError);
    expect(() => stressDoc({ scenes: 1, elementsPerScene: LIMITS.elementsPerScene + 1 })).toThrow(
      TypeError,
    );
    expect(() => stressDoc({ scenes: 0, elementsPerScene: 1 })).toThrow(TypeError);
  });
});

describe("overLimitDoc", () => {
  it("越界元素被拒，issue 落在 elements 数组", () => {
    const result = safeParseDoc(overLimitDoc({ scenes: 1, elementsPerScene: LIMITS.elementsPerScene + 1 }));
    expect(result.success).toBe(false);
    if (result.success) return;
    const paths = result.error.issues.map((issue) => issue.path.join("."));
    expect(paths.some((path) => path.startsWith("scenes.0.elements"))).toBe(true);
  });

  it("越界场景被拒，issue 落在 scenes 数组", () => {
    const result = safeParseDoc(overLimitDoc({ scenes: LIMITS.scenes + 1, elementsPerScene: 1 }));
    expect(result.success).toBe(false);
    if (result.success) return;
    const paths = result.error.issues.map((issue) => issue.path.join("."));
    expect(paths.some((path) => path === "scenes")).toBe(true);
  });
});
