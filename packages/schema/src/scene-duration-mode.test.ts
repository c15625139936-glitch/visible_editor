/**
 * `Scene.durationMode`（`T-06`）。
 *
 * 三条判据：① 缺席照旧合法（老文档零迁移，语义=manual）；② `auto` 合法；
 * ③ 其它字符串被拒（不做"猜一个"的宽松解析）。
 */
import { describe, expect, it } from "vitest";
import { safeParseDoc } from "@repo/schema";

function docWith(scene: Record<string, unknown>): unknown {
  return {
    version: 1,
    id: "doc-duration-mode-schema",
    title: "时长模式",
    canvas: { width: 1920, height: 1080, background: "#FFFFFF" },
    scenes: [{ id: "s1", name: "S1", duration: 3000, elements: [], audio: [], animations: [], ...scene }],
  };
}

describe("Scene.durationMode", () => {
  it("缺席 = 合法（老文档零迁移）", () => {
    const result = safeParseDoc(docWith({}));
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.scenes[0]?.durationMode).toBeUndefined();
  });

  it("auto / manual 都合法", () => {
    for (const mode of ["auto", "manual"]) {
      const result = safeParseDoc(docWith({ durationMode: mode }));
      expect(result.success).toBe(true);
      if (!result.success) return;
      expect(result.data.scenes[0]?.durationMode).toBe(mode);
    }
  });

  it("未知字符串被拒", () => {
    expect(safeParseDoc(docWith({ durationMode: "smart" })).success).toBe(false);
  });
});
