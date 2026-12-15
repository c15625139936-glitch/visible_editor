/** T26-c2 元素 id 发号：纯函数，不起浏览器。 */
import { describe, expect, it } from "vitest";
import type { Doc, Element, Scene } from "@repo/schema";
import {
  ID_MAX_LENGTH,
  duplicateElementIds,
  isValidElementId,
  toIdBase,
  uniqueElementId,
  uniqueSceneId,
} from "./ids";

const el = (id: string): Element => ({ id } as unknown as Element);
const sceneOf = (ids: readonly string[]): Scene =>
  ({ id: "s1", name: "S1", duration: 5000, elements: ids.map(el) }) as unknown as Scene;

describe("T26-c2 元素 id 发号", () => {
  it("空场景给基座本身；被占则 -2、-3 递增", () => {
    expect(uniqueElementId(sceneOf([]))).toBe("el");
    expect(uniqueElementId(sceneOf(["el"]))).toBe("el-2");
    expect(uniqueElementId(sceneOf(["el", "el-2"]))).toBe("el-3");
    expect(uniqueElementId(sceneOf(["el-2"]))).toBe("el");
  });

  it("提示串压成合法基座：非法字符折 -、去首尾 -、空则 el", () => {
    expect(toIdBase("el 1")).toBe("el-1");
    expect(toIdBase("  --x/y--  ")).toBe("x-y");
    expect(toIdBase("第一幕")).toBe("el");
    expect(toIdBase("")).toBe("el");
  });

  it("超长提示截到 64；带 -2 后缀也不越界", () => {
    const long = "a".repeat(100);
    const base = toIdBase(long);
    expect(base).toHaveLength(ID_MAX_LENGTH);
    const next = uniqueElementId(sceneOf([base]), long);
    expect(next.length).toBeLessThanOrEqual(ID_MAX_LENGTH);
    expect(next.endsWith("-2")).toBe(true);
    expect(isValidElementId(next)).toBe(true);
  });

  it("合法 id 判定与 schema 同口径（64/65 边界）", () => {
    expect(isValidElementId("a-b_c1")).toBe(true);
    expect(isValidElementId("a".repeat(64))).toBe(true);
    expect(isValidElementId("a".repeat(65))).toBe(false);
    expect(isValidElementId("")).toBe(false);
    expect(isValidElementId("a/b")).toBe(false);
    expect(isValidElementId("第一幕")).toBe(false);
  });

  it("复制场景：按下标确定性重编，映射覆盖全部旧 id", () => {
    const map = duplicateElementIds("dup-scene", [el("t1"), el("s1"), el("t3")]);
    expect([...map.entries()]).toEqual([
      ["t1", "dup-scene-0"],
      ["s1", "dup-scene-1"],
      ["t3", "dup-scene-2"],
    ]);
    for (const id of map.values()) expect(isValidElementId(id)).toBe(true);
  });

  it("复制场景：场景 id 超长时截前 56 位，下标后缀仍塞进 64", () => {
    const map = duplicateElementIds("s".repeat(64), [el("a"), el("b")]);
    const first = map.get("a") ?? "";
    expect(first).toBe(`${"s".repeat(56)}-0`);
    expect(first.length).toBe(58);
    expect(isValidElementId(first)).toBe(true);
  });
});

const docOf = (ids: readonly string[]): Doc =>
  ({ id: "d1", scenes: ids.map((id) => ({ ...sceneOf([]), id })) }) as unknown as Doc;

describe("T43-d 场景 id 发号", () => {
  it("空文档给基座；被占则 -2、-3 递增", () => {
    expect(uniqueSceneId(docOf([]))).toBe("scene");
    expect(uniqueSceneId(docOf(["scene"]))).toBe("scene-2");
    expect(uniqueSceneId(docOf(["scene", "scene-2"]), "scene")).toBe("scene-3");
    expect(uniqueSceneId(docOf(["scene-outro"]), "scene-outro")).toBe("scene-outro-2");
  });

  it("与元素发号共用字符集规则：非法提示串折成合法基座", () => {
    expect(uniqueSceneId(docOf([]), "  --x/y--  ")).toBe("x-y");
  });
});
