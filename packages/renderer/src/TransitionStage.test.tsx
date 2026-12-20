/**
 * 转场合成（A-05）的样式与结构。
 *
 * 全程断言**具体字符串/数字**：转场最典型的错法是方向符号反了、该动的一层没动，
 * 这两种错在"渲染出来看一眼"时很难分辨（尤其 push 四向），但落到 style 上就是
 * `-25%` 与 `25%` 的差别。组件结构用 `renderToStaticMarkup` 验——它正是导出路径
 * 走的那个入口（`buildFrameMarkup`），比 jsdom 更贴近产物。
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createElement } from "@repo/element-spec";
import type { Element, Scene } from "@repo/schema";
import { transitionLayerStyles, TransitionStage } from "./TransitionStage";
import { transitionLayerStyles as stylesReexport } from "./index";
import type { RenderSnapshot } from "./SceneRenderer";

describe("transitionLayerStyles 的位移口径", () => {
  it("fade：只有新层动，上一幕完全不动", () => {
    const styles = transitionLayerStyles("fade", 0.5);
    expect(styles.from).toEqual({});
    expect(styles.to.opacity).toBe(0.5);
  });

  it("push-left：上一幕左移 −25%，新场景从右侧 75% 处进来", () => {
    const styles = transitionLayerStyles("push-left", 0.25);
    expect(styles.from.transform).toBe("translate3d(-25%, 0, 0)");
    expect(styles.to.transform).toBe("translate3d(75%, 0, 0)");
  });

  it("push-right：符号与 push-left 相反", () => {
    const styles = transitionLayerStyles("push-right", 0.25);
    expect(styles.from.transform).toBe("translate3d(25%, 0, 0)");
    expect(styles.to.transform).toBe("translate3d(-75%, 0, 0)");
  });

  it("push-up / push-down：走 Y 轴，两者符号相反", () => {
    const up = transitionLayerStyles("push-up", 0.5);
    expect(up.from.transform).toBe("translate3d(0, -50%, 0)");
    expect(up.to.transform).toBe("translate3d(0, 50%, 0)");
    const down = transitionLayerStyles("push-down", 0.5);
    expect(down.from.transform).toBe("translate3d(0, 50%, 0)");
    expect(down.to.transform).toBe("translate3d(0, -50%, 0)");
  });

  it("zoom：上一幕不动，新层 scale 0.6→1 且同步淡入（p=0.5 → 0.8 / 0.5）", () => {
    const styles = transitionLayerStyles("zoom", 0.5);
    expect(styles.from).toEqual({});
    expect(styles.to.transform).toBe("scale(0.8)");
    expect(styles.to.opacity).toBe(0.5);
  });

  it("wipe：裁掉右边 (1−p)，p=0.25 → 右侧 75% 不可见", () => {
    expect(transitionLayerStyles("wipe", 0.25).to.clipPath).toBe("inset(0 75% 0 0)");
    expect(transitionLayerStyles("wipe", 1).to.clipPath).toBe("inset(0 0% 0 0)");
  });

  it("进度被夹到 0–1，NaN 按 0（-1 / 2 / NaN 都不许算出越界位移）", () => {
    expect(transitionLayerStyles("fade", -1).to.opacity).toBe(0);
    expect(transitionLayerStyles("fade", 2).to.opacity).toBe(1);
    expect(transitionLayerStyles("fade", Number.NaN).to.opacity).toBe(0);
  });

  it("百分比只留两位小数，不把浮点噪声写进 style", () => {
    // 1/3 → 33.33%，而不是 33.33333333333333%
    expect(transitionLayerStyles("push-left", 1 / 3).from.transform).toBe("translate3d(-33.33%, 0, 0)");
  });

  it("从包入口可拿到（播放页只从 @repo/renderer 导入，不该多一条深路径）", () => {
    expect(stylesReexport).toBe(transitionLayerStyles);
  });
});

/** 建一幕：只有一条文字元素，够验"两层各自画出了不同的场景" */
function sceneWith(id: string, duration: number, text: string, elementId: string): Scene {
  const element: Element = createElement(
    "text",
    { text, transform: { x: 0, y: 0, width: 0.5, height: 0.2 }, timing: { start: 0, duration } },
    { id: elementId },
  );
  return { id, name: id, duration, background: "#FFFFFF", elements: [element], audio: [], animations: [] };
}

describe("TransitionStage 的结构", () => {
  const from = sceneWith("s1", 3000, "上一幕", "t1");
  const to = sceneWith("s2", 4000, "这一幕", "t2");
  const emptySnapshot: RenderSnapshot = { localT: 0, elements: [] };

  it("两层：先上一幕后新一幕（DOM 顺序决定谁能盖住谁）", () => {
    const markup = renderToStaticMarkup(
      <TransitionStage
        input={{ kind: "fade", progress: 0.5, fromScene: from, fromSnapshot: emptySnapshot }}
        scene={to}
        snapshot={emptySnapshot}
        canvas={{ width: 1920, height: 1080, background: "#FFFFFF", fps: 30 }}
      />,
    );
    expect(markup).toContain('data-role="transition-stage"');
    expect(markup).toContain('data-kind="fade"');
    expect(markup).toContain('data-progress="0.5"');
    const fromAt = markup.indexOf('data-role="transition-from"');
    const toAt = markup.indexOf('data-role="transition-to"');
    expect(fromAt).toBeGreaterThan(-1);
    expect(toAt).toBeGreaterThan(fromAt);
  });

  it("进度写进 data-progress 且四舍五入到 4 位（1/3 → 0.3333）", () => {
    const markup = renderToStaticMarkup(
      <TransitionStage
        input={{ kind: "push-left", progress: 1 / 3, fromScene: from, fromSnapshot: emptySnapshot }}
        scene={to}
        snapshot={emptySnapshot}
        canvas={{ width: 1920, height: 1080, background: "#FFFFFF", fps: 30 }}
      />,
    );
    expect(markup).toContain('data-progress="0.3333"');
    expect(markup).toContain("translate3d(-33.33%, 0, 0)");
  });
});
