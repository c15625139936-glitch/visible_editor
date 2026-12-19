/**
 * T54：擦除（clip-path）与打字机（按字符切）在渲染树上的样子。
 *
 * 两条纪律：① 没给进度时渲染结果与 T53 逐字节一致（老文档零变化）；
 * ② 打字机未显示的部分要**留占位**，否则居中文字会一个字一个字往左抖。
 */
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "@repo/element-spec";
import type { Canvas, Element, Scene } from "@repo/schema";
import { SceneRenderer, type RenderSnapshot } from "./SceneRenderer";
import "./renderers";

const canvas: Canvas = { width: 1920, height: 1080, background: "#FFFFFF", fps: 30 };

const scene: Scene = {
  id: "s1",
  name: "T54",
  duration: 4000,
  background: "#FFFFFF",
  elements: [],
  audio: [],
  animations: [],
};

function textElement(): Element {
  return createElement(
    "text",
    {
      text: "一二三四",
      style: { fontSize: 32, align: "center" },
      transform: { x: 0.2, y: 0.2, width: 0.4, height: 0.12, rotation: 0 },
    },
    { id: "t1" },
  );
}

function markup(element: Element, props: RenderSnapshot["elements"][number]["props"]): string {
  const snapshot: RenderSnapshot = { localT: 0, elements: [{ element, visible: true, props }] };
  return renderToStaticMarkup(
    <SceneRenderer scene={scene} snapshot={snapshot} canvas={canvas} />,
  );
}

describe("T54 擦除", () => {
  it("没给 wipe 时不写 clip-path（老文档不变）", () => {
    expect(markup(textElement(), {})).not.toContain("clip-path");
  });

  it("wipe=0：整块被裁掉（inset 右侧 100%）", () => {
    expect(markup(textElement(), { wipe: 0 })).toContain("clip-path:inset(0 100% 0 0)");
  });

  it("wipe=0.25：右侧留 75% 未露出", () => {
    expect(markup(textElement(), { wipe: 0.25 })).toContain("clip-path:inset(0 75% 0 0)");
  });

  it("wipe=1：不留 clip-path（完整可见，避免多一层合成）", () => {
    expect(markup(textElement(), { wipe: 1 })).not.toContain("clip-path");
  });

  it("wipe 越界先夹取：1.5 当 1、-0.3 当 0", () => {
    expect(markup(textElement(), { wipe: 1.5 })).not.toContain("clip-path");
    expect(markup(textElement(), { wipe: -0.3 })).toContain("clip-path:inset(0 100% 0 0)");
  });
});

describe("T54 打字机", () => {
  it("没给 reveal 时就是原文，不套 span（与 T53 前的结构一致）", () => {
    const out = markup(textElement(), {});
    expect(out).toContain("一二三四");
    expect(out).not.toContain("element-text-visible");
  });

  it("reveal=0.5：前两个字可见，后两个字留占位且 visibility:hidden", () => {
    const out = markup(textElement(), { reveal: 0.5 });
    expect(out).toContain("data-role=\"element-text-visible\"");
    expect(out).toContain("一二");
    expect(out).toContain("visibility:hidden");
    // 整段文字仍然在 DOM 里（占位），所以居中排版不会随字移动
    expect(out).toContain("三四");
  });

  it("reveal=0：一个字都不显示，但占位完整", () => {
    const out = markup(textElement(), { reveal: 0 });
    expect(out).toContain("data-role=\"element-text-visible\"");
    expect(out).toContain("visibility:hidden");
    expect(out).toContain("一二三四");
  });

  it("reveal=1：整段直接输出，不套 span", () => {
    const out = markup(textElement(), { reveal: 1 });
    expect(out).not.toContain("element-text-visible");
    expect(out).toContain("一二三四");
  });
});
