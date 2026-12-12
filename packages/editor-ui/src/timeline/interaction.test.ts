import { describe, expect, it } from "vitest";
import { applyDrag, timelineDeltaMs } from "./interaction";

const PX = 0.08;

describe("timelineDeltaMs", () => {
  it("向右位移换算成毫秒并取整", () => {
    expect(timelineDeltaMs(80, PX)).toBe(1000);
  });
  it("向左位移保留负号", () => {
    expect(timelineDeltaMs(-40, PX)).toBe(-500);
  });
  it("倍率非法时退缺省", () => {
    expect(timelineDeltaMs(80, 0)).toBe(1000);
  });
});

describe("applyDrag move", () => {
  it("普通位移按绝对毫秒累加", () => {
    expect(
      applyDrag({ mode: "move", startMs: 200, durationMs: 200, sceneStartMs: 0, sceneDurationMs: 500 }, 8, PX, []),
    ).toEqual({ startMs: 300, durationMs: 200, snappedToMs: null });
  });
  it("越左界先夹回场景起点，远处参考点不吸", () => {
    expect(
      applyDrag({ mode: "move", startMs: 0, durationMs: 200, sceneStartMs: 0, sceneDurationMs: 500 }, -80, PX, [400]),
    ).toEqual({ startMs: 0, durationMs: 200, snappedToMs: null });
  });
  it("阈值内吸到参考点", () => {
    expect(
      applyDrag({ mode: "move", startMs: 250, durationMs: 150, sceneStartMs: 0, sceneDurationMs: 500 }, 4, PX, [305]),
    ).toEqual({ startMs: 305, durationMs: 150, snappedToMs: 305 });
  });
});

describe("applyDrag trim", () => {
  it("trim-end 越场景末尾后吸在末尾", () => {
    expect(
      applyDrag({ mode: "trim-end", startMs: 100, durationMs: 200, sceneStartMs: 0, sceneDurationMs: 500 }, 30, PX, [500]),
    ).toEqual({ startMs: 100, durationMs: 400, snappedToMs: 500 });
  });
  it("trim-start 推过头压到最短 50ms", () => {
    expect(
      applyDrag({ mode: "trim-start", startMs: 100, durationMs: 200, sceneStartMs: 0, sceneDurationMs: 500 }, 30, PX, [250]),
    ).toEqual({ startMs: 250, durationMs: 50, snappedToMs: 250 });
  });
  it("trim-start 吸到相邻块边缘", () => {
    expect(
      applyDrag({ mode: "trim-start", startMs: 100, durationMs: 300, sceneStartMs: 0, sceneDurationMs: 500 }, 20, PX, [345]),
    ).toEqual({ startMs: 345, durationMs: 55, snappedToMs: 345 });
  });
});
