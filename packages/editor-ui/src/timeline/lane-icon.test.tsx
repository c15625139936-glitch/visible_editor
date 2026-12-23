/**
 * M7 轨道头图标（静态渲染，与包内其它 Timeline 用例同风格：editor-ui 不引 jsdom）。
 *
 * 钉三件事：
 * ① 五种轨道各有自己的图标，且图标按**行种类**选，不按文字猜（文字是可改的，行 key 不是）；
 * ② 图标是 `aria-hidden` 的——旁边就是文字标签，读屏不该念两遍；
 * ③ 文字标签仍在（图标是补充，不是替代）。
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Doc } from "@repo/schema";
import { Timeline } from "./Timeline.tsx";

function makeDoc(): Doc {
  return {
    version: 1,
    id: "doc-lane",
    title: "lane",
    canvas: { width: 1280, height: 720, background: "#FFFFFF", fps: 30 },
    scenes: [
      {
        id: "s1",
        name: "S1",
        duration: 4000,
        background: "#FFFFFF",
        elements: [
          {
            id: "e1",
            type: "text",
            name: "标题",
            text: "标题",
            transform: { x: 0.1, y: 0.1, width: 0.4, height: 0.2, rotation: 0 },
            timing: { start: 0, duration: 2000 },
            style: { fontSize: 32, align: "left" },
          },
        ],
        audio: [{ id: "a1", src: "data:audio/wav;base64,AAA", start: 0, duration: 1000, volume: 1 }],
        animations: [
          { targetId: "e1", property: "x", keyframes: [{ t: 0, value: 0, easing: "linear" }] },
        ],
      },
    ],
  } as unknown as Doc;
}

function renderTimeline(): string {
  return renderToStaticMarkup(createElement(Timeline, { doc: makeDoc(), selectedSceneId: "s1" }));
}

describe("M7 轨道头图标", () => {
  it("五种轨道各拿到自己的图标：场景/元素/关键帧/音频/全局", () => {
    const html = renderTimeline();
    const icons = [...html.matchAll(/data-icon="([a-z]+)"/g)].map((match) => match[1]);
    expect(new Set(icons)).toEqual(new Set(["scene", "element", "keyframe", "audio", "global"]));
  });

  it("图标对读屏隐藏（旁边就有文字标签，不该念两遍）", () => {
    const html = renderTimeline();
    const tags = [...html.matchAll(/<svg[^>]*data-role="timeline-lane-icon"[^>]*>/g)].map(
      (match) => match[0],
    );
    expect(tags.length).toBeGreaterThanOrEqual(5);
    for (const tag of tags) expect(tag).toContain('aria-hidden="true"');
  });

  it("轨道标签文字仍在（图标不替代文字）", () => {
    const html = renderTimeline();
    expect(html).toContain("场景轨");
    expect(html).toContain("关键帧 x");
    expect(html).toContain("音频 1");
  });
});
