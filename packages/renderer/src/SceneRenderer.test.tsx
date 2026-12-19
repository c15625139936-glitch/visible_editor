/**
 * 帧容器 + 分发用例（X06 验收 5–6）。
 *
 * 关注的是容器职责：opacity 覆盖、绘制顺序、裁剪、未知类型兜底。
 * 元素内容细节在 renderers/renderers.test.tsx。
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
  name: "验收场景",
  duration: 4000,
  background: "#FFFAF0",
  elements: [],
  audio: [],
  animations: [],
};

function makeTextElement(id: string, opacity?: number): Element {
  return createElement(
    "text",
    {
      text: `内容 ${id}`,
      style: { fontSize: 24, align: "left" },
      ...(opacity === undefined ? {} : { opacity }),
    },
    { id },
  );
}

function renderScene(snapshot: RenderSnapshot): string {
  return renderToStaticMarkup(
    <SceneRenderer scene={scene} snapshot={snapshot} canvas={canvas} />,
  );
}

describe("T49 hidden", () => {
  it("快照说 visible=true 但元素 hidden=true 时不产出 DOM", () => {
    const element: Element = { ...makeTextElement("hh", 1), hidden: true };
    const markup = renderScene({
      localT: 0,
      elements: [{ element, visible: true, props: {} }],
    });
    expect(markup).not.toContain("内容 hh");
  });

  it("对照组：hidden=false 的同款元素照常画出", () => {
    const element: Element = { ...makeTextElement("hh", 1), hidden: false };
    const markup = renderScene({
      localT: 0,
      elements: [{ element, visible: true, props: {} }],
    });
    expect(markup).toContain("内容 hh");
  });
});

describe("SceneRenderer 分发", () => {
  it("props.opacity 覆盖元素自身 opacity，其余样式字段不受影响", () => {
    const element = makeTextElement("o1", 1);
    const markup = renderScene({
      localT: 0,
      elements: [{ element, visible: true, props: { opacity: 0.4 } }],
    });

    expect(markup).toMatch(/opacity:0?\.4/);
    // 同一次渲染里字号照常输出，说明覆盖只作用于 opacity
    expect(markup).toContain("font-size:24px");
    expect(markup).toContain("text-align:left");

    // 对照：无覆盖时用元素自身值
    const plain = renderScene({
      localT: 0,
      elements: [{ element, visible: true, props: {} }],
    });
    expect(plain).toMatch(/opacity:1/);
  });

  it("未知 type 不崩溃，渲染灰块兜底并带出类型名", () => {
    // 联合里没有 unknown，运行时它可能来自更高版本的文档；这里只做类型收窄用不到的形状
    const rogue = {
      ...makeTextElement("rogue-1"),
      type: "unknown",
    } as unknown as Element;

    const markup = renderScene({
      localT: 0,
      elements: [{ element: rogue, visible: true, props: {} }],
    });

    expect(markup).toContain("data-element-type=\"unknown\"");
    expect(markup).toContain("未知元素：unknown");
    expect(markup).toContain("background-color:#D4D4D4");
  });

  it("visible=false 的元素不产出 DOM，其余元素保持 snapshot 顺序", () => {
    const a = makeTextElement("a");
    const b = makeTextElement("b");
    const c = makeTextElement("c");

    const markup = renderScene({
      localT: 1200,
      elements: [
        { element: a, visible: true, props: {} },
        { element: b, visible: false, props: {} },
        { element: c, visible: true, props: {} },
      ],
    });

    const positions = ["a", "c"].map((id) => markup.indexOf(`data-element-id="${id}"`));
    expect(positions[0]).toBeGreaterThan(-1);
    expect(positions[1]!).toBeGreaterThan(positions[0]!);
    expect(markup).not.toContain('data-element-id="b"');
    // 容器裁剪 + 场景背景
    expect(markup).toContain("overflow:hidden");
    expect(markup).toContain("background-color:#FFFAF0");
  });

  it("容器把定位与 rotate 交给 rect，渲染器只填内容", () => {
    const element = createElement(
      "text",
      {
        text: "定位",
        style: { fontSize: 20 },
        transform: { x: 0.25, y: 0.5, width: 0.5, height: 0.2, rotation: 30 },
      },
      { id: "pos-1" },
    );
    const markup = renderScene({
      localT: 0,
      elements: [{ element, visible: true, props: {} }],
    });

    expect(markup).toContain("left:480px");
    expect(markup).toContain("top:540px");
    expect(markup).toContain("width:960px");
    expect(markup).toContain("height:384px");
    expect(markup).toContain("rotate(30deg)");
    expect(markup).toContain("transform-origin:center");
  });

  it("scale 只作用于外层容器的 CSS 缩放，不改变像素定位", () => {
    const element = makeTextElement("scale-1");
    const snapshot: RenderSnapshot = {
      localT: 0,
      elements: [{ element, visible: true, props: {} }],
    };
    const scaled = renderToStaticMarkup(
      <SceneRenderer scene={scene} snapshot={snapshot} canvas={canvas} scale={0.5} />,
    );
    const plain = renderScene(snapshot);

    expect(scaled).toContain("scale(0.5)");
    expect(plain).not.toContain("scale(");
    // 元素容器仍走文档像素值（默认 transform.x = 0.2 · 1920 = 384）
    expect(scaled).toContain("left:384px");
    expect(plain).toContain("left:384px");
  });
});
