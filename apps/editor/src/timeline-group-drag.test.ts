/**
 * M6 整组拖动：判定层（纯函数）。
 *
 * 只钉一件事，但它是最容易做错的一件：**哪一种拖动算"整组"**。
 * 判错的两种方向都很难看——该整组的只动一块（用户以为选择丢了），
 * 不该整组的整组跑了（拖第四块却搬走选中的三块）。
 */
import { describe, expect, it } from "vitest";
import type { BlockMoveIntent } from "@repo/editor-ui";
import { groupDragDelta } from "./timeline-group-drag.ts";

const scene = {
  elements: [
    { id: "a", timing: { start: 0 } },
    { id: "b", timing: { start: 1000 } },
    { id: "c", timing: { start: 2000 } },
  ],
};

function intent(over: Partial<BlockMoveIntent>): BlockMoveIntent {
  return {
    blockId: "element:a",
    kind: "element",
    sceneId: "s1",
    elementId: "a",
    mode: "move",
    startMs: 100,
    durationMs: 1000,
    snappedToMs: null,
    ...over,
  } as BlockMoveIntent;
}

describe("M6 整组拖动判定", () => {
  it("拖选中集合里的一块 → 返回位移 delta（不是目标位置）", () => {
    // a 原本 0，拖到 100 → delta 100
    expect(groupDragDelta(intent({ startMs: 100 }), ["a", "b"], scene)).toBe(100);
  });

  it("往左拖也是同一个 delta（负值）", () => {
    // b 原本 1000，拖到 900 → delta -100
    expect(groupDragDelta(intent({ elementId: "b", startMs: 900 }), ["a", "b"], scene)).toBe(-100);
  });

  it("只选中一块 → 不算整组", () => {
    expect(groupDragDelta(intent({ startMs: 100 }), ["a"], scene)).toBeNull();
  });

  it("拖的是没被选中的第四块 → 不算整组（哪怕有选中集合）", () => {
    expect(groupDragDelta(intent({ elementId: "c", startMs: 2100 }), ["a", "b"], scene)).toBeNull();
  });

  it("非元素块（场景/音频/关键帧）一律单块", () => {
    expect(groupDragDelta(intent({ kind: "scene", elementId: undefined }), ["a", "b"], scene)).toBeNull();
    expect(groupDragDelta(intent({ kind: "audio", elementId: undefined }), ["a", "b"], scene)).toBeNull();
  });

  it("场景查不到（比如被删了）→ 退回单块，不猜", () => {
    expect(groupDragDelta(intent({}), ["a", "b"], undefined)).toBeNull();
  });

  it("元素不在这个场景里 → 退回单块", () => {
    expect(groupDragDelta(intent({ elementId: "ghost" }), ["a", "b"], scene)).toBeNull();
  });
});
