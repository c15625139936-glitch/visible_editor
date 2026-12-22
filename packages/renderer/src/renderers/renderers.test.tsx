/**
 * 四个元素渲染器的输出用例（X06 验收 1–4）。
 *
 * 用 react-dom/server 的 renderToStaticMarkup，不引 jsdom：这一层要断言的是
 * "元素内容长什么样"，CSS 序列化进 style 字符串就够，无需真实 DOM。
 * import "./index" 触发四个渲染器注册。
 */
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement, ReactNode } from "react";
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

/** 取渲染器产出的 vnode（不序列化），供断言 props / ref 等非 markup 层面的契约 */
function renderVNode(
  element: Element,
  args: Partial<ElementSlotArgs> = {},
): ReactElement<Record<string, unknown>> {
  const render = getElementRenderer(element.type);
  if (render === undefined) throw new Error(`渲染器未注册：${element.type}`);
  return render({
    element,
    rect: toPixelRect(element.transform, canvas),
    props: {},
    scale: 1,
    resolveAsset: (url) => url,
    ...args,
  }) as ReactElement<Record<string, unknown>>;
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

  it("T52：有 crop 时套一层裁切窗，图被放大平移进去", () => {
    const element = createElement(
      "image",
      { src: "https://cdn.test/a.png", crop: { x: 0.5, y: 0.5, width: 0.5, height: 0.5 } },
      { id: "i7" },
    );
    const markup = renderContent(element);
    // 窗口：overflow:hidden 才裁得掉
    expect(markup).toContain('data-role="element-image-crop"');
    expect(markup).toContain("overflow:hidden");
    // 图仍是唯一的 element-image，且放大到 200% 并左上各退 100%
    expect(markup).toContain('data-role="element-image"');
    expect(markup).toContain("width:200%");
    expect(markup).toContain("height:200%");
    expect(markup).toContain("left:-100%");
    expect(markup).toContain("top:-100%");
    expect(markup).toContain("max-width:none");
  });

  it("T52：没有 crop 时不出现裁切窗（结构与 T50 一致）", () => {
    const markup = renderContent(
      createElement("image", { src: "https://cdn.test/a.png" }, { id: "i8" }),
    );
    expect(markup).not.toContain("element-image-crop");
    expect(markup).not.toContain("overflow:hidden");
  });

  it("T52：圆角与边框挂在裁切窗上，不挂在被放大的图上", () => {
    const element = createElement(
      "image",
      {
        src: "https://cdn.test/a.png",
        radius: 0.1,
        borderWidth: 2,
        borderColor: "#00FF00",
        crop: { x: 0, y: 0, width: 0.5, height: 0.5 },
        transform: { x: 0.1, y: 0.1, width: 0.3, height: 0.1, rotation: 0 },
      },
      { id: "i9" },
    );
    const markup = renderContent(element);
    // 0.1 × min(576, 192) = 19.2px，落在窗口的 style 上
    const wrapperEnd = markup.indexOf('<img data-role="element-image"');
    const wrapper = markup.slice(0, wrapperEnd);
    expect(wrapper).toContain("border-radius:19.2px");
    expect(wrapper).toContain("border:2px solid #00FF00");
    // 图上不该再带圆角（会跟着放大倍数跑偏）
    expect(markup.slice(wrapperEnd)).not.toContain("border-radius");
  });

  it("T50：缺省时不写 borderRadius / border / filter（老文档渲染不变）", () => {
    const element = createElement("image", { src: "https://cdn.test/a.png" }, { id: "i2" });
    const markup = renderContent(element);
    expect(markup).not.toContain("border-radius");
    expect(markup).not.toContain("border:");
    expect(markup).not.toContain("filter:");
  });

  it("T50：圆角按短边换算成 px（0.25 × min(576, 192) = 48px）", () => {
    // 1920 宽画布；transform.height 也乘画布**宽**（toPixelRect 的口径），
    // 所以 0.3 × 0.1 得到 576 × 192 像素，短边 192
    const element = createElement(
      "image",
      {
        src: "https://cdn.test/a.png",
        radius: 0.25,
        transform: { x: 0.1, y: 0.1, width: 0.3, height: 0.1, rotation: 0 },
      },
      { id: "i3" },
    );
    const markup = renderContent(element);
    expect(markup).toContain("border-radius:48px");
  });

  it("T50：边框用 box-sizing:border-box，元素尺寸不被撑大", () => {
    const element = createElement(
      "image",
      { src: "https://cdn.test/a.png", borderWidth: 4, borderColor: "#FF0000" },
      { id: "i4" },
    );
    const markup = renderContent(element);
    expect(markup).toContain("border:4px solid #FF0000");
    expect(markup).toContain("box-sizing:border-box");
  });

  it("T50：滤镜三项合成一条 filter，只有偏离 1 才写", () => {
    const element = createElement(
      "image",
      { src: "https://cdn.test/a.png", brightness: 0.8, contrast: 1.2, saturation: 0 },
      { id: "i5" },
    );
    const markup = renderContent(element);
    expect(markup).toContain("filter:brightness(0.8) contrast(1.2) saturate(0)");
    // 全 1 等于没滤镜
    const plain = renderContent(
      createElement(
        "image",
        { src: "https://cdn.test/a.png", brightness: 1, contrast: 1, saturation: 1 },
        { id: "i6" },
      ),
    );
    expect(plain).not.toContain("filter:");
  });

  it("video 输出 muted 与 poster，preload 默认 auto、playsinline，且不出现循环属性", () => {
    const element = createElement(
      "video",
      {
        src: "https://cdn.test/clip.mp4",
        poster: "https://cdn.test/poster.jpg",
        muted: true,
        loop: true, // 即便文档里开了循环，受控化后 renderer 也不输出该属性（循环归时间轴）
      },
      { id: "v1" },
    );
    const markup = renderContent(element);

    expect(markup).toContain("muted");
    expect(markup).toContain("poster=\"https://cdn.test/poster.jpg\"");
    expect(markup).toContain("src=\"https://cdn.test/clip.mp4\"");
    expect(markup).toContain('preload="auto"');
    // React SSR 输出驼峰 playsInline=""，HTML 解析时浏览器会归一化为小写属性
    expect(markup).toMatch(/playsinline=""/i);
    // F1 / CHG-037 D3：渲染树里不得出现循环属性
    expect(markup).not.toMatch(/loop/i);
  });

  it("F2 受控契约：同一 t 两次渲染 vnode 一致，不写 currentTime，ref 接驳到注入的 attach", () => {
    const element = createElement(
      "video",
      { src: "https://cdn.test/clip.mp4", muted: true, loop: false },
      { id: "v2" },
    );
    const attach = (_el: HTMLVideoElement | null): void => undefined;
    const args: Partial<ElementSlotArgs> = { attachVideoElement: attach, videoPreload: "auto" };

    const first = renderVNode(element, args);
    const second = renderVNode(element, args);

    // 时间归池：renderer 从不写 currentTime（两次都不出现该 prop），
    // 故池写在真实节点上的进度不会被重渲染覆盖 → 同一 t 两次渲染 currentTime 相同。
    expect(first.props["currentTime"]).toBeUndefined();
    expect(second.props["currentTime"]).toBeUndefined();
    // 两次渲染产出的 props（除 React 内部 ref 外）逐字段相等：无任何随帧变化的时间字段。
    const { ref: _r1, ...p1 } = first.props;
    const { ref: _r2, ...p2 } = second.props;
    expect(p1).toEqual(p2);
    // ref 接驳渠道：画面元素通过注入的 attach 交出去（CHG-037 D1）
    expect(first.props["ref"]).toBe(attach);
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

  it("shape 渐变：语义角度 0（从左到右）→ CSS 90deg，且不再输出背景纯色", () => {
    const element = createElement(
      "shape",
      {
        shape: "rect",
        fill: "#FF0000",
        fillMode: "gradient",
        gradient: { type: "linear", angle: 0, from: "#3B82F6", to: "#9333EA" },
        transform: { x: 0, y: 0, width: 0.5, height: 0.25, rotation: 0 },
      },
      { id: "s5" },
    );
    const markup = renderContent(element);
    expect(markup).toContain("background-image:linear-gradient(90deg, #3B82F6, #9333EA)");
    // fill 还在数据里（切回纯色不丢色），但这次绘制不用它
    expect(markup).not.toContain("background-color:#FF0000");
  });

  it("shape 渐变：90° 是自上而下，359° 落到 449deg 仍合法", () => {
    const paint = (angle: number) =>
      renderContent(
        createElement(
          "shape",
          {
            shape: "rect",
            fillMode: "gradient",
            gradient: { type: "linear", angle, from: "#000000", to: "#FFFFFF" },
          },
          { id: `s-a${String(angle)}` },
        ),
      );
    expect(paint(90)).toContain("linear-gradient(180deg, #000000, #FFFFFF)");
    expect(paint(359)).toContain("linear-gradient(449deg, #000000, #FFFFFF)");
  });

  it("shape 渐变：fillMode 是 solid 时忽略 gradient（切回纯色立刻生效）", () => {
    const element = createElement(
      "shape",
      {
        shape: "rect",
        fill: "#00FF00",
        fillMode: "solid",
        gradient: { type: "linear", angle: 0, from: "#3B82F6", to: "#9333EA" },
      },
      { id: "s6" },
    );
    const markup = renderContent(element);
    expect(markup).toContain("background-color:#00FF00");
    expect(markup).not.toContain("linear-gradient");
  });

  it("shape 直线渐变：改用有高度的条 + linear-gradient，不再用 border-top", () => {
    const element = createElement(
      "shape",
      {
        shape: "line",
        fillMode: "gradient",
        gradient: { type: "linear", angle: 45, from: "#FF0000", to: "#0000FF" },
        stroke: { color: "#123456", width: 4 },
      },
      { id: "s7" },
    );
    const markup = renderContent(element);
    expect(markup).toContain("height:4px");
    expect(markup).toContain("background-image:linear-gradient(135deg, #FF0000, #0000FF)");
    expect(markup).not.toContain("border-top");
  });
});
