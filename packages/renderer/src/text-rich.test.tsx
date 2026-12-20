/**
 * 富文本渲染（E-03）。
 *
 * 五组断言：
 * 1. 分段样式真的落到每个 `<span>` 上（字重/斜体/下划线/颜色）；
 * 2. 没有 `runs` 时与 E-03 之前**结构一致**（不套 span），老文档零变化；
 * 3. 打字机（T54）跨段切片：按整段文字数切，段内只截自己那一段；
 * 4. 白名单：多余键（`href` / `onclick`）进不了 DOM，HTML 文本原样当字面量；
 * 5. 随内容撑高：`height:auto` + `min-height:100%` + `overflow:visible`。
 */
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "@repo/element-spec";
import type { Canvas, Element, Scene, TextElement } from "@repo/schema";
import { SceneRenderer, type RenderSnapshot } from "./SceneRenderer";
import "./renderers";

const canvas: Canvas = { width: 1920, height: 1080, background: "#FFFFFF", fps: 30 };

const scene: Scene = {
  id: "s1",
  name: "E-03",
  duration: 4000,
  background: "#FFFFFF",
  elements: [],
  audio: [],
  animations: [],
};

function text(style: Partial<TextElement["style"]> = {}, extra: Partial<TextElement> = {}): TextElement {
  return createElement(
    "text",
    {
      text: "一二三四",
      style: { fontSize: 32, ...style },
      transform: { x: 0.2, y: 0.2, width: 0.4, height: 0.12, rotation: 0 },
      ...extra,
    },
    { id: "t1" },
  );
}

function markup(element: Element, props: RenderSnapshot["elements"][number]["props"] = {}): string {
  const snapshot: RenderSnapshot = { localT: 0, elements: [{ element, visible: true, props }] };
  return renderToStaticMarkup(<SceneRenderer scene={scene} snapshot={snapshot} canvas={canvas} />);
}

const RICH = text({}, {
  runs: [
    { text: "一", bold: true },
    { text: "二", italic: true, underline: true },
    { text: "三四", color: "#D92D20" },
  ],
});

describe("E-03 分段渲染", () => {
  it("三段各产出 span，样式逐项落到位", () => {
    const out = markup(RICH);
    expect(out).toContain('data-role="element-text-run"');
    expect(out).toContain('data-runs="3"');
    // 段 1：加粗 700
    expect(out).toContain("font-weight:700");
    // 段 2：斜体 + 下划线
    expect(out).toContain("font-style:italic");
    expect(out).toContain("text-decoration:underline");
    // 段 3：颜色
    expect(out).toContain("color:#D92D20");
    // 三段文字按顺序出现
    expect(out.indexOf("一")).toBeLessThan(out.indexOf("二"));
    expect(out.indexOf("二")).toBeLessThan(out.indexOf("三四"));
  });

  it("没有 runs 时结构与老版本一致：不套 span、不带 data-runs", () => {
    const out = markup(text());
    expect(out).toContain("一二三四");
    expect(out).not.toContain("element-text-run");
    expect(out).not.toContain("data-runs");
  });

  it("整块下划线：div 上带 text-decoration", () => {
    expect(markup(text({ underline: true }))).toContain("text-decoration:underline");
    expect(markup(text())).not.toContain("text-decoration:underline");
  });
});

describe("E-03 打字机跨段", () => {
  it("reveal=0.5：前两字可见，后两字 hidden 但仍在 DOM", () => {
    const out = markup(RICH, { reveal: 0.5 });
    expect(out).toContain('data-role="element-text-visible"');
    expect(out).toContain("visibility:hidden");
    // 四个字一个不少（占位完整，居中排版不抖）
    for (const char of ["一", "二", "三", "四"]) expect(out).toContain(char);
    // 段 3 的两个字都在 pending 里：它的 visible span 不存在
    expect(out.match(/element-text-visible/g)?.length).toBe(2);
  });

  it("reveal=1：整段直接输出分段样式，不套 visible/pending", () => {
    const out = markup(RICH, { reveal: 1 });
    expect(out).not.toContain("element-text-visible");
    expect(out).toContain("font-weight:700");
  });
});

describe("E-03 白名单 / 禁止内联 HTML", () => {
  it("段上的多余键（href / onclick）进不了 DOM", () => {
    // 手搓的非法快照：schema 会拒，但渲染器自己也得收干净（它是播放页与导出的唯一出口）
    const rogue = {
      ...text(),
      runs: [{ text: "一", href: "javascript:alert(1)", onclick: "alert(1)" }],
    } as unknown as Element;
    const out = markup(rogue);
    expect(out).toContain("一");
    expect(out).not.toContain("href");
    expect(out).not.toContain("onclick");
    expect(out).not.toContain("javascript:");
  });

  it("非法颜色退回元素级颜色（不写进 style）", () => {
    const rogue = {
      ...text(),
      runs: [{ text: "一", color: "url(javascript:alert(1))" }],
    } as unknown as Element;
    const out = markup(rogue);
    expect(out).not.toContain("javascript:");
    expect(out).not.toContain("url(");
  });

  it("文字里的 HTML 是字面量，不产出真实标签", () => {
    const element = createElement(
      "text",
      {
        text: '<img src=x onerror="alert(1)"><b>粗</b>',
        style: { fontSize: 32 },
        transform: { x: 0.2, y: 0.2, width: 0.4, height: 0.12, rotation: 0 },
      },
      { id: "t9" },
    );
    const out = markup(element);
    expect(out).toContain("&lt;img");
    expect(out).not.toContain("<img");
    expect(out).not.toContain("<b>");
  });

  it("空段被过滤，剩下的段照常渲染", () => {
    const rogue = { ...text(), runs: [{ text: "" }, { text: "一二三四" }] } as unknown as Element;
    const out = markup(rogue);
    expect(out).toContain('data-runs="1"');
    expect(out).toContain("一二三四");
  });
});

describe("E-03 随内容撑高", () => {
  it("autoHeight：height auto + min-height 100% + overflow visible", () => {
    const out = markup(text({ autoHeight: true }));
    expect(out).toContain("height:auto");
    expect(out).toContain("min-height:100%");
    expect(out).toContain("overflow:visible");
  });

  it("缺省仍是 100% 高 + 裁掉溢出（老文档不变）", () => {
    const out = markup(text());
    expect(out).toContain("height:100%");
    expect(out).toContain("overflow:hidden");
  });

  it("自动换行：长英文词按框宽断开", () => {
    expect(markup(text())).toContain("overflow-wrap:break-word");
  });
});
