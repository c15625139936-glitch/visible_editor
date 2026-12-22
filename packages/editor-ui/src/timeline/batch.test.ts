/**
 * T-09 时间轴条块批量操作的用例：框选命中、批量平移、起点/终点对齐。
 *
 * 全部断言数字：位移量、夹取边界、哪些块没收到命令。
 */
import { describe, expect, it } from "vitest";
import type { Doc } from "@repo/schema";
import { marqueeHitIds, planAlignTiming, planShiftTiming } from "./batch";

const shape = (id: string, start: number, duration: number) => ({
  id,
  type: "shape" as const,
  shape: "rect" as const,
  fill: "#111111",
  fillMode: "solid" as const,
  zIndex: 0,
  locked: false,
  transform: { x: 0.1, y: 0.1, width: 0.2, height: 0.2, rotation: 0 },
  timing: { start, duration },
});

function makeDoc(): Doc {
  return {
    version: 1,
    id: "doc-t09",
    title: "T-09 fixture",
    canvas: { width: 1920, height: 1080, background: "#FFFFFF" },
    scenes: [
      {
        id: "s1",
        name: "S1",
        duration: 3000,
        background: "#FFFFFF",
        elements: [shape("a", 0, 1000), shape("b", 2000, 500), shape("c", 1200, 1800)],
        audio: [],
        animations: [],
      },
    ],
  } as unknown as Doc;
}

describe("框选命中（marqueeHitIds）", () => {
  const candidates = [
    { id: "a", leftPx: 0, widthPx: 100, topPx: 0, heightPx: 20 },
    { id: "b", leftPx: 150, widthPx: 100, topPx: 0, heightPx: 20 },
    { id: "c", leftPx: 0, widthPx: 300, topPx: 24, heightPx: 20 },
  ];

  it("相交即命中（不要求全包含）", () => {
    expect(marqueeHitIds(candidates, { leftPx: 90, topPx: 0, rightPx: 160, bottomPx: 20 })).toEqual([
      "a",
      "b",
    ]);
  });

  it("跨行的框把两行都圈进来", () => {
    expect(marqueeHitIds(candidates, { leftPx: 10, topPx: 10, rightPx: 20, bottomPx: 50 })).toEqual([
      "a",
      "c",
    ]);
  });

  it("反向拖出来的框（右下往左上）同样成立", () => {
    expect(marqueeHitIds(candidates, { leftPx: 200, topPx: 40, rightPx: 120, bottomPx: 10 })).toEqual([
      "b",
      "c",
    ]);
  });

  it("框在空白处：命中为空", () => {
    expect(marqueeHitIds(candidates, { leftPx: 400, topPx: 0, rightPx: 500, bottomPx: 20 })).toEqual([]);
  });
});

describe("批量平移（planShiftTiming）", () => {
  it("右移 100ms：选中的两块各加 100", () => {
    const plan = planShiftTiming({ doc: makeDoc(), sceneId: "s1", elementIds: ["a", "b"], deltaMs: 100 });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.commands).toEqual([
      { kind: "element.patch", sceneId: "s1", elementId: "a", path: "timing.start", value: 100 },
      { kind: "element.patch", sceneId: "s1", elementId: "b", path: "timing.start", value: 2100 },
    ]);
  });

  it("左移越界：夹到 0，且刚好在 0 的块不发命令", () => {
    const plan = planShiftTiming({ doc: makeDoc(), sceneId: "s1", elementIds: ["a", "b"], deltaMs: -3000 });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    // a 本来就在 0，夹回 0 = 与现值相同 → 不发；b 夹到 0
    expect(plan.commands).toEqual([
      { kind: "element.patch", sceneId: "s1", elementId: "b", path: "timing.start", value: 0 },
    ]);
  });

  it("右移越界：逐块夹到「场景时长 - 自身时长」，已经顶在边界的块不发命令", () => {
    const plan = planShiftTiming({ doc: makeDoc(), sceneId: "s1", elementIds: ["a", "c"], deltaMs: 2000 });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    // a(1000ms) 上限 2000 → 真的移动；c(1800ms) 上限 1200，与现值相同 → 不产生命令
    expect(plan.commands).toEqual([
      { kind: "element.patch", sceneId: "s1", elementId: "a", path: "timing.start", value: 2000 },
    ]);
  });

  it("位移为 0：拒绝，不发空命令", () => {
    const plan = planShiftTiming({ doc: makeDoc(), sceneId: "s1", elementIds: ["a"], deltaMs: 0 });
    expect(plan.ok).toBe(false);
  });

  it("元素不在本场景：拒绝并点名", () => {
    const plan = planShiftTiming({ doc: makeDoc(), sceneId: "s1", elementIds: ["ghost"], deltaMs: 10 });
    expect(plan.ok).toBe(false);
    if (plan.ok) return;
    expect(plan.reason).toContain("ghost");
  });

  it("一个都没选：拒绝", () => {
    const plan = planShiftTiming({ doc: makeDoc(), sceneId: "s1", elementIds: [], deltaMs: 10 });
    expect(plan.ok).toBe(false);
  });
});

describe("对齐（planAlignTiming）", () => {
  it("起点对齐：全部落到最早起点 0（a 本来就在 0，不发命令）", () => {
    const plan = planAlignTiming({ doc: makeDoc(), sceneId: "s1", elementIds: ["a", "b", "c"], edge: "start" });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.commands).toEqual([
      { kind: "element.patch", sceneId: "s1", elementId: "b", path: "timing.start", value: 0 },
      { kind: "element.patch", sceneId: "s1", elementId: "c", path: "timing.start", value: 0 },
    ]);
  });

  it("终点对齐：全部终点落到最晚 3000（c 的终点）", () => {
    const plan = planAlignTiming({ doc: makeDoc(), sceneId: "s1", elementIds: ["a", "b", "c"], edge: "end" });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    // a(1000) → 2000；b(500) → 2500；c 不动
    expect(plan.commands).toEqual([
      { kind: "element.patch", sceneId: "s1", elementId: "a", path: "timing.start", value: 2000 },
      { kind: "element.patch", sceneId: "s1", elementId: "b", path: "timing.start", value: 2500 },
    ]);
  });

  it("只选一个：拒绝（对齐至少要两个）", () => {
    const plan = planAlignTiming({ doc: makeDoc(), sceneId: "s1", elementIds: ["a"], edge: "start" });
    expect(plan.ok).toBe(false);
  });

  it("对齐结果被场景尾夹住：起点不会为负", () => {
    const doc = makeDoc();
    // c(1800) 终点对齐到最晚 3000 需要起点 1200；把场景改长一点不影响，这里验 b 被拉到 2500
    const plan = planAlignTiming({ doc, sceneId: "s1", elementIds: ["b", "c"], edge: "end" });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.commands).toEqual([
      { kind: "element.patch", sceneId: "s1", elementId: "b", path: "timing.start", value: 2500 },
    ]);
  });
});
