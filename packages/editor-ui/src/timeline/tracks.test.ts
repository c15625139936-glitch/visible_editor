import { describe, expect, it } from "vitest";
import { parseDoc, SCHEMA_VERSION } from "@repo/schema";
import type { Doc } from "@repo/schema";
import { L1_ROW_KEY, L3_LABEL, buildTracks, placeBlocks } from "./tracks";

const AUDIO_SRC = "https://example.com/demo.wav";

function makeDoc(): Doc {
  return parseDoc({
    version: SCHEMA_VERSION,
    id: "doc-t28-tracks",
    title: "轨道用例",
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
        animations: [
          {
            targetId: "el-1",
            property: "x",
            keyframes: [
              { t: 0, value: 0.1 },
              { t: 200, value: 0.5 },
            ],
          },
        ],
      },
      {
        id: "sc-2",
        name: "第二幕",
        duration: 700,
        elements: [
          {
            id: "el-2",
            name: "正文",
            type: "text",
            text: "第二幕正文",
            style: { fontSize: 32 },
            timing: { start: 100, duration: 300 },
            transform: { x: 0.1, y: 0.3, width: 0.6, height: 0.2 },
          },
        ],
        audio: [{ id: "cue-2", src: AUDIO_SRC, start: 50, duration: 200 }],
        animations: [
          {
            targetId: "el-2",
            property: "opacity",
            keyframes: [
              { t: 0, value: 0 },
              { t: 150, value: 1 },
            ],
          },
        ],
      },
    ],
  });
}

describe("三层轨道（T28-a）", () => {
  it("L1 只有一条轨，全部场景横向排开且起点是前缀和", () => {
    const tracks = buildTracks(makeDoc(), "sc-1");
    const sceneRows = tracks.rows.filter((row) => row.lane === "L1");
    expect(sceneRows.length).toBe(1);
    expect(sceneRows[0]?.key).toBe(L1_ROW_KEY);
    const scenes = tracks.blocks.filter((block) => block.kind === "scene");
    expect(scenes.map((block) => [block.startMs, block.endMs])).toEqual([
      [0, 500],
      [500, 1200],
    ]);
  });

  it("L2 只在选中场景内展开，关键帧按元素起点换算成绝对毫秒", () => {
    const tracks = buildTracks(makeDoc(), "sc-2");
    const l2Rows = tracks.rows.filter((row) => row.lane === "L2");
    expect(l2Rows.map((row) => row.label)).toEqual(["正文", "关键帧 opacity", "音频 1"]);

    const keyframes = tracks.blocks.filter((block) => block.kind === "keyframe");
    expect(keyframes.map((block) => block.startMs)).toEqual([600, 750]);

    const element = tracks.blocks.find((block) => block.kind === "element");
    expect(element?.startMs).toBe(600);
    expect(element?.endMs).toBe(900);

    const audio = tracks.blocks.find((block) => block.kind === "audio");
    expect(audio?.startMs).toBe(550);
    expect(audio?.endMs).toBe(750);
  });

  it("L3 是空轨：没有文档级音频就不伪造全局声音", () => {
    const tracks = buildTracks(makeDoc(), "sc-1");
    const l3Rows = tracks.rows.filter((row) => row.lane === "L3");
    expect(l3Rows.map((row) => row.label)).toEqual([L3_LABEL]);
    expect(tracks.blocks.filter((block) => block.lane === "L3")).toEqual([]);
    expect(tracks.rows[tracks.rows.length - 1]?.lane).toBe("L3");
  });

  it("选中场景不存在时 L2 整段缺席，L1 与 L3 仍在", () => {
    const tracks = buildTracks(makeDoc(), "sc-missing");
    expect(tracks.rows.map((row) => row.lane)).toEqual(["L1", "L3"]);
    expect(tracks.blocks.every((block) => block.lane === "L1")).toBe(true);
  });

  it("1000 条块只返回与窗口相交的那些", () => {
    const blocks = Array.from({ length: 1000 }, (_, index) => ({
      id: `b-${String(index)}`,
      lane: "L1" as const,
      rowKey: L1_ROW_KEY,
      startMs: index * 100,
      endMs: index * 100 + 100,
      label: `块 ${String(index)}`,
      kind: "scene" as const,
    }));
    const placed = placeBlocks(blocks, { startMs: 5000, endMs: 18500 }, 0.08);
    expect(placed.length).toBeGreaterThan(0);
    expect(placed.length).toBeLessThanOrEqual(200);
    expect(placed.length).toBeLessThan(1000);
  });

  it("零宽的关键帧仍给最小宽度，短块不会消失", () => {
    const tracks = buildTracks(makeDoc(), "sc-2");
    const placed = placeBlocks(tracks.blocks, { startMs: 0, endMs: 1200 }, 0.08);
    const keyframe = placed.filter((entry) => entry.block.kind === "keyframe");
    expect(keyframe.map((entry) => entry.widthPx)).toEqual([2, 2]);
  });
});

describe("L4-b 多轨拆行", () => {
  function docWithTwoTracks(): Doc {
    const base = makeDoc();
    return {
      ...base,
      scenes: base.scenes.map((scene) =>
        scene.id === "sc-1"
          ? {
              ...scene,
              animations: [
                ...scene.animations,
                {
                  targetId: "el-1",
                  property: "opacity" as const,
                  keyframes: [
                    { t: 0, value: 0, easing: "linear" as const },
                    { t: 300, value: 1, easing: "linear" as const },
                  ],
                },
              ],
            }
          : scene,
      ),
    };
  }

  it("同一元素的两条轨各占一行，label 带属性名", () => {
    const tracks = buildTracks(docWithTwoTracks(), "sc-1");
    const kfRows = tracks.rows.filter((row) => row.keyframeProperty !== undefined);
    expect(kfRows.map((row) => row.label)).toEqual(["关键帧 x", "关键帧 opacity"]);
    expect(kfRows.map((row) => row.keyframeProperty)).toEqual(["x", "opacity"]);
  });

  it("关键帧块落在各自的行，元素行不再承载关键帧", () => {
    const tracks = buildTracks(docWithTwoTracks(), "sc-1");
    const keys = new Set(
      tracks.blocks.filter((block) => block.kind === "keyframe").map((block) => block.rowKey),
    );
    expect(keys.size).toBe(2);
    const elementRow = tracks.rows.find((row) => row.key === "L2:el-1");
    expect(elementRow?.keyframeProperty).toBeUndefined();
    const audioRow = tracks.rows.find((row) => row.label === "音频 1");
    expect(audioRow?.keyframeProperty).toBeUndefined();
  });
});
