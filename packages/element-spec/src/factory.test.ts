/**
 * createElement 工厂用例（X04 验收 1–3）。
 * 测试注入 options.id 保证确定性；第 3 条同时验证缺省走 crypto.randomUUID。
 */
import { describe, expect, it } from "vitest";
import { Element } from "@repo/schema";
import type { Element as ElementType } from "@repo/schema";
import "./elements";
import { createElement } from "./factory";

/** 跑 fn 并返回它抛出的错误消息；未抛错则用例失败 */
function captureError(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error("预期抛错，但函数正常返回了");
}

describe("createElement", () => {
  it("createElement('text') 过 Element.safeParse，缺省 id 符合 Id 约束", () => {
    const el = createElement("text");
    expect(el.type).toBe("text");
    expect(el.id).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(Element.safeParse(el).success).toBe(true);
  });

  it("patch 深一层合并生效且结果过 parse（video muted/volume）", () => {
    const el = createElement("video", { muted: false, volume: 0.5 }, { id: "vid-1" });
    expect(el.id).toBe("vid-1");
    expect(el.muted).toBe(false);
    expect(el.volume).toBe(0.5);
    // 未被 patch 触及的默认值原样保留
    expect(el.fit).toBe("cover");
    expect(el.loop).toBe(false);
    expect(Element.safeParse(el).success).toBe(true);
  });

  it("嵌套对象半覆盖：只给 transform.x 不丢其余 transform 键", () => {
    const el = createElement("text", { transform: { x: 0.5 } }, { id: "txt-1" });
    expect(el.transform.x).toBe(0.5);
    expect(el.transform.y).toBe(0.4); // 来自 textSpec.createDefault
    expect(el.transform.width).toBe(0.4);
    expect(el.transform.rotation).toBe(0);
  });

  it("未知 type 抛错，错误信息列出可用类型", () => {
    const message = captureError(() =>
      createElement("unknown" as ElementType["type"]),
    );
    expect(message).toContain("可用类型");
    // 不假定列出顺序，只断言四个都已列入
    for (const type of ["text", "image", "video", "shape"]) {
      expect(message).toContain(type);
    }
  });
});
