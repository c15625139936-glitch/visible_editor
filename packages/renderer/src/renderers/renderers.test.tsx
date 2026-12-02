/**
 * 四个元素渲染器的输出用例（X06 验收 1–4）。
 *
 * 用 react-dom/server 的 renderToStaticMarkup，不引 jsdom：这一层要断言的是
 * "元素内容长什么样"，CSS 序列化进 style 字符串就够，无需真实 DOM。
 * import "./index" 触发四个渲染器注册。
 */
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import { createElement } from "@repo/element-spec";
import type { Canvas, Element } from "@repo/schema";
import type { ElementSlotArgs } from "../SceneRenderer";
import { toPixelRect } from "../geometry";
import { getElementRenderer } from "./registry";
import "./index";

const canvas: Canvas = { width: 1920, height: 1080, background: "#FFFFFF", fps: 30 };

/** 只取内容：定位由 SceneRenderer 负责，这些用例刻意不带容器 */
function renderContent(
  element: Element,
  options: { props?: ElementSlotArgs["props"]; resolveAsset?: (url: string) => string } = {},
): string {
  const render = getElementRenderer(element.type);
  if (render === undefined) throw new Error(`渲染器未注册：${element.type}`);

  const args: ElementSlotArgs = {
    element,
    rect: toPixelRect(element.transform, canvas),
    props: options.props ?? {},
    scale: 1,
    resolveAsset: options.resolveAsset ?? ((url) => url),
  };
  const node = render(args) as ReactNode;
  return renderToStaticMarkup(<>{node}</>);
}

describe("元素渲染器输出", () => {
  it("text 输出 font-size 与 text-align，且文本原样出现", () => {
    const element = createElement(
      "text",
      {
        text: "第一行\n第二行",
        style: { fontSize: 28, align: "center", color: "#FF0000" },
      },
      { id: "t1" },
    );
    const markup = renderContent(element);

    expect(markup).toContain("font-size:28px");
    expect(markup).toContain("text-align:center");
    expect(markup).toContain("color:#FF0000");
    expect(markup).toContain("white-space:pre-wrap");
    expect(markup).toContain("第一行");
  });

  it("image 输出 object-fit:contain 与 alt，URL 经 resolveAsset", () => {
    const element = createElement(
      "image",
      { src: "https://cdn.test/a.png", fit: "contain", alt: "示意图" },
      { id: "i1" },
    );
    const markup = renderContent(element, {
      resolveAsset: (url) => `https://mirror.test/${encodeURIComponent(url)}`,
    });

    expect(markup).toContain("object-fit:contain");
    expect(markup).toContain('alt="示意图"');
    expect(markup).toContain("draggable=\"false\"");
    expect(markup).toContain(encodeURIComponent("https://cdn.test/a.png"));
    // 内容不自己做定位
    expect(markup).not.toContain("position:absolute");
  });

  it("video 输出 muted 与 poster，带 preload=metadata 与 playsinline", () => {
    const element = createElement(
      "video",
      {
        src: "https://cdn.test/clip.mp4",
        poster: "https://cdn.test/poster.jpg",
        muted: true,
        loop: false,
      },
      { id: "v1" },
    );
    const markup = renderContent(element);

    expect(markup).toContain("muted");
    expect(markup).toContain("poster=\"https://cdn.test/poster.jpg\"");
    expect(markup).toContain("src=\"https://cdn.test/clip.mp4\"");
    expect(markup).toContain('preload="metadata"');
    // React SSR 输出驼峰 playsInline=""，HTML 解析时浏览器会归一化为小写属性
    expect(markup).toMatch(/playsinline=""/i);
  });

  it("shape rect 的 border-radius 恰为 radius · rect.width", () => {
    const element = createElement(
      "shape",
      {
        shape: "rect",
        fill: "#00FF00",
        radius: 0.25,
        stroke: { color: "#000000", width: 2 },
        transform: { x: 0, y: 0, width: 0.5, height: 0.25, rotation: 0 },
      },
      { id: "s1" },
    );
    const rect = toPixelRect(element.transform, canvas);
    const markup = renderContent(element);

    expect(rect.width).toBe(960);
    expect(markup).toContain(`border-radius:${0.25 * rect.width}px`);
    expect(markup).toContain("background-color:#00FF00");
    expect(markup).toContain("border:2px solid #000000");
  });

  it("shape ellipse 用 50% 圆角，line 用 border-top 取 stroke 颜色", () => {
    const ellipse = createElement("shape", { shape: "ellipse", radius: 0.25 }, { id: "s2" });
    const line = createElement(
      "shape",
      { shape: "line", stroke: { color: "#123456", width: 3 } },
      { id: "s3" },
    );
    const lineNoStroke = createElement("shape", { shape: "line", fill: "#654321" }, { id: "s4" });

    expect(renderContent(ellipse)).toContain("border-radius:50%");
    expect(renderContent(line)).toContain("border-top:3px solid #123456");
    // 无 stroke 的 line 回落 fill
    expect(renderContent(lineNoStroke)).toContain("border-top:1px solid #654321");
  });
});
