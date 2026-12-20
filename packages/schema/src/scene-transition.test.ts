/**
 * 场景转场（A-05）的 schema 侧。
 *
 * 三件事分开钉：① 两字段各自的范围（200–2000ms）；② 跨字段约束（转场不能比场景长，
 * 否则永远播不完）；③ 缺省 = 没有这个键（老文档零迁移，`transitionAt` 读 undefined 即不转场）。
 */
import { describe, expect, it } from "vitest";
import { Scene } from "./scene";

const base = {
  id: "s1",
  name: "场景 1",
  duration: 5000,
  background: "#FFFFFF",
  elements: [],
  audio: [],
  animations: [],
};

function parse(patch: Record<string, unknown>) {
  return Scene.safeParse({ ...base, ...patch });
}

describe("Scene.transition 取值范围", () => {
  it("缺省合法且解析结果里没有 transition 键", () => {
    const parsed = parse({});
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect("transition" in parsed.data).toBe(false);
  });

  it("8 种 kind 都收，none 也收（等价于缺席，UI 用它表示「无」）", () => {
    for (const kind of ["none", "fade", "push-left", "push-right", "push-up", "push-down", "zoom", "wipe"]) {
      expect(parse({ transition: { kind, durationMs: 600 } }).success).toBe(true);
    }
  });

  it("不在枚举里的 kind 拒", () => {
    expect(parse({ transition: { kind: "slide", durationMs: 600 } }).success).toBe(false);
  });

  it("时长端点 200 / 2000 都收，199 与 2001 拒（不做静默夹取）", () => {
    expect(parse({ transition: { kind: "fade", durationMs: 200 } }).success).toBe(true);
    expect(parse({ transition: { kind: "fade", durationMs: 2000 } }).success).toBe(true);
    expect(parse({ transition: { kind: "fade", durationMs: 199 } }).success).toBe(false);
    expect(parse({ transition: { kind: "fade", durationMs: 2001 } }).success).toBe(false);
  });

  it("小数毫秒拒（时间一律整数毫秒）", () => {
    expect(parse({ transition: { kind: "fade", durationMs: 600.5 } }).success).toBe(false);
  });
});

describe("转场与场景时长的跨字段约束", () => {
  it("转场等于场景时长：收（整幕都是转场，虽然怪但自洽）", () => {
    expect(parse({ duration: 800, transition: { kind: "fade", durationMs: 800 } }).success).toBe(true);
  });

  it("转场比场景长：拒，报错指向 transition.durationMs 并带两个数", () => {
    const parsed = parse({ duration: 500, transition: { kind: "fade", durationMs: 900 } });
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    const issue = parsed.error.issues[0];
    expect(issue?.path).toEqual(["transition", "durationMs"]);
    expect(issue?.message).toContain("900");
    expect(issue?.message).toContain("500");
  });
});
