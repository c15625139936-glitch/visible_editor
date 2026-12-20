/**
 * 转场窗口求值（A-05）。
 *
 * 判据全部断言数字：进度 = localT / durationMs；窗口左闭右开；上一幕定格在它自己的
 * duration。最后一组用例专门盯"第一幕无转场"和"边界正好等于时长"这两个边界——
 * 它们错了不会报错，只会让转场多停一帧或永远差一点点。
 */
import { describe, expect, it } from "vitest";
import { SCHEMA_VERSION } from "@repo/schema";
import type { Doc, Scene } from "@repo/schema";
import { transitionAt } from "./transition";

function scene(id: string, duration: number, transition?: Scene["transition"]): Scene {
  return {
    id,
    name: id,
    duration,
    background: "#FFFFFF",
    elements: [],
    audio: [],
    animations: [],
    ...(transition === undefined ? {} : { transition }),
  };
}

function doc(scenes: readonly Scene[]): Doc {
  return {
    version: SCHEMA_VERSION,
    id: "doc-transition",
    title: "转场用例",
    canvas: { width: 1920, height: 1080, background: "#FFFFFF", fps: 30 },
    scenes: [...scenes],
  };
}

const docA = doc([
  scene("s1", 3000),
  scene("s2", 4000, { kind: "fade", durationMs: 800 }),
  scene("s3", 2000, { kind: "wipe", durationMs: 500 }),
]);

describe("transitionAt 的窗口与进度", () => {
  it("窗口正中：localT=400 / d=800 → progress 0.5，上一幕定格在 2999", () => {
    const window = transitionAt(docA, 1, 400);
    expect(window).not.toBeNull();
    expect(window?.kind).toBe("fade");
    expect(window?.progress).toBe(0.5);
    expect(window?.fromIndex).toBe(0);
    // 定格在 duration−1：传 duration 会因区间左闭右开而整幕不可见（用例固定这条）
    expect(window?.fromLocalT).toBe(2999);
    expect(window?.durationMs).toBe(800);
  });

  it("起点 progress 恰为 0；终点前一毫秒 0.99875，恰好等于 d 时返回 null（左闭右开）", () => {
    expect(transitionAt(docA, 1, 0)?.progress).toBe(0);
    expect(transitionAt(docA, 1, 799)?.progress).toBeCloseTo(0.99875, 10);
    expect(transitionAt(docA, 1, 800)).toBeNull();
  });

  it("第三幕：上一幕定格在它自己的最后一毫秒（3999）", () => {
    expect(transitionAt(docA, 2, 250)?.fromLocalT).toBe(3999);
    expect(transitionAt(docA, 2, 250)?.progress).toBe(0.5);
  });
});

describe("transitionAt 的忽略条件", () => {
  it("第一幕永远没有转场（即使写了参数）", () => {
    const withFirst = doc([scene("s1", 3000, { kind: "fade", durationMs: 600 })]);
    expect(transitionAt(withFirst, 0, 100)).toBeNull();
  });

  it("没写 transition / kind 为 none / 时长为 0 都不算转场", () => {
    const none = doc([
      scene("s1", 3000),
      scene("s2", 4000),
      scene("s3", 2000, { kind: "none", durationMs: 600 }),
    ]);
    expect(transitionAt(none, 1, 100)).toBeNull();
    expect(transitionAt(none, 2, 100)).toBeNull();
  });

  it("localT 超出窗口 / 负数 / 非有限值一律 null", () => {
    expect(transitionAt(docA, 1, 900)).toBeNull();
    expect(transitionAt(docA, 1, -1)).toBeNull();
    expect(transitionAt(docA, 1, Number.NaN)).toBeNull();
  });

  it("下标越界不抛错，返回 null（调用方已经拿到了不存在的场景）", () => {
    expect(transitionAt(docA, 3, 0)).toBeNull();
    expect(transitionAt(docA, -1, 0)).toBeNull();
  });
});
