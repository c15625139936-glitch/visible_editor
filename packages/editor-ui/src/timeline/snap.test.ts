import { describe, expect, it } from "vitest";
import { parseDoc, SCHEMA_VERSION } from "@repo/schema";
import type { Doc } from "@repo/schema";
import { SNAP_THRESHOLD_PX, clampTiming, collectSnapPoints, snapMs, splitTimingAt } from "./snap";

const AUDIO_SRC = "https://example.com/demo.wav";
const PX = 0.08;

function makeDoc(): Doc {
  return parseDoc({
    version: SCHEMA_VERSION,
    id: "doc-t29-snap",
    title: "吸附用例",
    canvas: { width: 1280, height: 720 },
    scenes: [
      {
        id: "sc-1",
        name: "第一幕",
        duration: 500,
        elements: [
          {
            id: "el-1",
            type: "shape",
            shape: "rect",
            timing: { start: 0, duration: 500 },
            transform: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 },
          },
        ],
        audio: [{ id: "cue-1", src: AUDIO_SRC, start: 0, duration: 400 }],
      },
      {
        id: "sc-2",
        name: "第二幕",
        duration: 700,
        elements: [
          {
            id: "el-2",
            type: "shape",
            shape: "rect",
            timing: { start: 100, duration: 500 },
            transform: { x: 0.2, y: 0.2, width: 0.2, height: 0.2 },
          },
        ],
      },
    ],
  });
}

const DOC = makeDoc();

describe("collectSnapPoints", () => {
  it("收场景边界与其他块起止，去重升序", () => {
    expect(collectSnapPoints(DOC, "sc-1", "element:el-1")).toEqual([0, 400, 500, 1200]);
  });
  it("排除被拖块自身的起止", () => {
    expect(collectSnapPoints(DOC, "sc-1", "audio:cue-1")).toEqual([0, 500, 1200]);
  });
});

describe("snapMs", () => {
  it("阈值内吸最近点", () => {
    expect(snapMs(460, [400, 500], PX)).toEqual({ valueMs: 500, snappedToMs: 500 });
  });
  it("阈值外不动", () => {
    expect(snapMs(300, [400, 500], PX)).toEqual({ valueMs: 300, snappedToMs: null });
  });
  it("恰好压在阈值上算命中", () => {
    expect(snapMs(475, [400], PX)).toEqual({ valueMs: 400, snappedToMs: 400 });
  });
  it("空点集原值返回", () => {
    expect(snapMs(321, [], PX)).toEqual({ valueMs: 321, snappedToMs: null });
  });
  it("放大后像素阈值折算的毫秒变小", () => {
    expect(snapMs(462, [500], 0.8)).toEqual({ valueMs: 462, snappedToMs: null });
  });
  it("阈值常量是 6px", () => {
    expect(SNAP_THRESHOLD_PX).toBe(6);
  });
});

describe("clampTiming", () => {
  it("move 左越界夹回场景起点", () => {
    expect(clampTiming({ startMs: -100, durationMs: 200 }, "move", 0, 500)).toEqual({
      startMs: 0,
      durationMs: 200,
    });
  });
  it("move 右越界夹到场景末尾", () => {
    expect(clampTiming({ startMs: 400, durationMs: 200 }, "move", 0, 500)).toEqual({
      startMs: 300,
      durationMs: 200,
    });
  });
  it("move 时长超过场景时压到场景长", () => {
    expect(clampTiming({ startMs: 0, durationMs: 800 }, "move", 0, 500)).toEqual({
      startMs: 0,
      durationMs: 500,
    });
  });
  it("move 在第二幕按绝对毫秒夹", () => {
    expect(clampTiming({ startMs: 1600, durationMs: 200 }, "move", 500, 700)).toEqual({
      startMs: 1000,
      durationMs: 200,
    });
  });
  it("trim-start 夹最短时长", () => {
    expect(clampTiming({ startMs: 190, durationMs: 10 }, "trim-start", 0, 500)).toEqual({
      startMs: 150,
      durationMs: 50,
    });
  });
  it("trim-start 左越界夹回场景起点", () => {
    expect(clampTiming({ startMs: -50, durationMs: 250 }, "trim-start", 0, 500)).toEqual({
      startMs: 0,
      durationMs: 200,
    });
  });
  it("trim-end 夹场景末尾", () => {
    expect(clampTiming({ startMs: 100, durationMs: 450 }, "trim-end", 0, 500)).toEqual({
      startMs: 100,
      durationMs: 400,
    });
  });
  it("trim-end 夹最短时长", () => {
    expect(clampTiming({ startMs: 100, durationMs: 10 }, "trim-end", 0, 500)).toEqual({
      startMs: 100,
      durationMs: 50,
    });
  });
});

describe("splitTimingAt", () => {
  it("正常一分为二", () => {
    expect(splitTimingAt({ startMs: 0, durationMs: 400 }, 150)).toEqual([
      { startMs: 0, durationMs: 150 },
      { startMs: 150, durationMs: 250 },
    ]);
  });
  it("头段短于最短时拒绝", () => {
    expect(splitTimingAt({ startMs: 0, durationMs: 400 }, 20)).toBeNull();
  });
  it("尾段短于最短时拒绝", () => {
    expect(splitTimingAt({ startMs: 0, durationMs: 400 }, 380)).toBeNull();
  });
  it("正好等于最短时允许", () => {
    expect(splitTimingAt({ startMs: 0, durationMs: 400 }, 50)).toEqual([
      { startMs: 0, durationMs: 50 },
      { startMs: 50, durationMs: 350 },
    ]);
  });
});
