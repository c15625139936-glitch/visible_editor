import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { parseDoc, SCHEMA_VERSION } from "@repo/schema";
import type { Doc } from "@repo/schema";
import { Timeline } from "./Timeline";

const ELEMENT_TRANSFORM = { x: 0.1, y: 0.1, width: 0.2, height: 0.2 };

function makeDoc(sceneCount: number, sceneMs: number): Doc {
  const scenes = Array.from({ length: sceneCount }, (_, index) => ({
    id: `big-${String(index)}`,
    name: `场景 ${String(index)}`,
    duration: sceneMs,
    elements: [
      {
        id: `big-el-${String(index)}`,
        type: "shape" as const,
        shape: "rect" as const,
        timing: { start: 0, duration: sceneMs },
        transform: ELEMENT_TRANSFORM,
      },
    ],
  }));
  return parseDoc({
    version: SCHEMA_VERSION,
    id: "doc-t28-timeline",
    title: "时间轴组件",
    canvas: { width: 1280, height: 720 },
    scenes,
  });
}

function countRole(html: string, role: string): number {
  return html.split(`data-role="${role}"`).length - 1;
}

describe("Timeline 组件（T28-a）", () => {
  it("接了 onBlockMove 才有 trim 手柄：场景块各 1 个右缘", () => {
    const plain = renderToStaticMarkup(
      createElement(Timeline, { doc: makeDoc(2, 500), selectedSceneId: "big-0" }),
    );
    expect(countRole(plain, "timeline-trim")).toBe(0);

    const wired = renderToStaticMarkup(
      createElement(Timeline, {
        doc: makeDoc(2, 500),
        selectedSceneId: "big-0",
        onBlockMove: () => undefined,
      }),
    );
    expect(countRole(wired, "timeline-trim")).toBe(4);
  });

  it("三条轨道都在：L1 场景轨、L2 选中场景、L3 全局轨", () => {
    const html = renderToStaticMarkup(
      createElement(Timeline, { doc: makeDoc(2, 500), selectedSceneId: "big-1" }),
    );
    expect(countRole(html, "timeline-lane")).toBe(3);
    expect(countRole(html, "timeline-block")).toBe(3);
    expect(html).toContain("场景轨");
    expect(html).toContain("全局轨");
  });

  it("播放头只在给了 playheadMs 时画一条线，越界不画", () => {
    const bare = renderToStaticMarkup(
      createElement(Timeline, { doc: makeDoc(2, 500), selectedSceneId: "big-0" }),
    );
    expect(countRole(bare, "timeline-playhead")).toBe(0);

    const withHead = renderToStaticMarkup(
      createElement(Timeline, {
        doc: makeDoc(2, 500),
        selectedSceneId: "big-0",
        playheadMs: 250,
      }),
    );
    expect(countRole(withHead, "timeline-playhead")).toBe(1);

    const outOfRange = renderToStaticMarkup(
      createElement(Timeline, {
        doc: makeDoc(2, 500),
        selectedSceneId: "big-0",
        playheadMs: 5000,
      }),
    );
    expect(countRole(outOfRange, "timeline-playhead")).toBe(0);
  });

  it("500 条场景块只渲染窗口内的那些，轨道标签同样按窗口裁剪", () => {
    const html = renderToStaticMarkup(
      createElement(Timeline, { doc: makeDoc(500, 100), selectedSceneId: "big-0" }),
    );
    const blocks = countRole(html, "timeline-block");
    const lanes = countRole(html, "timeline-lane");
    expect(blocks).toBeGreaterThan(0);
    expect(blocks).toBeLessThanOrEqual(200);
    expect(blocks).toBeLessThan(500);
    expect(lanes).toBeLessThanOrEqual(4);
  });

  it("刻度只在窗口内生成，不从 0 一路铺到作品末尾", () => {
    const html = renderToStaticMarkup(
      createElement(Timeline, { doc: makeDoc(500, 100), selectedSceneId: "big-0" }),
    );
    expect(countRole(html, "timeline-tick")).toBeGreaterThan(0);
    expect(countRole(html, "timeline-tick")).toBeLessThan(30);
  });
});

describe("音频条渲染（TML-10b）", () => {
  it("音频块带 data-audio-id，e2e 与右键删除都靠它定位", () => {
    const doc = parseDoc({
      version: SCHEMA_VERSION,
      id: "doc-tml10b",
      title: "音频条渲染",
      canvas: { width: 1280, height: 720 },
      scenes: [
        {
          id: "s-audio",
          name: "带音频",
          duration: 4000,
          elements: [],
          audio: [{ id: "cue-1", src: "https://example.com/a.wav", start: 1000, duration: 1500 }],
        },
      ],
    });
    const html = renderToStaticMarkup(
      createElement(Timeline, {
        doc,
        selectedSceneId: "s-audio",
        onAudioRemove: () => undefined,
      }),
    );
    expect(countRole(html, "timeline-block")).toBe(2);
    expect(html).toContain('data-kind="audio"');
    expect(html).toContain('data-audio-id="cue-1"');
    expect(html).toContain("音频 1");
  });
});
