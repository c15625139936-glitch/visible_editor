/**
 * 视口几何与 SSR 合同（T18 验收 1–5）。
 *
 * 期望值一律字面量：`fitScale` 的 0.9、`gridStep` 的 40、transform 字符串全部手写，
 * 不从被测模块 import 常量当期望（40 号规则「断言纪律」：拿 MIN_SCALE 当期望值等于自我循环，
 * 常量改了断言跟着改，永远绿）。
 * 锚点那条按要求是"前后相等 + 容差 1e-9"，但同一条用例里另外把缩放后的 offset 也钉成字面量，
 * 免得一个自洽但算错的公式蒙过去。
 */
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  canvasToScreen,
  clampScale,
  fitScale,
  gridStep,
  screenToCanvas,
  zoomAt,
} from "./viewport-math";
import { Viewport } from "./Viewport";

/** 取 SSR 产物里第 n 个 style 属性值（0 = 外框，1 = 内层画布面） */
function styleOf(markup: string, index: number): string {
  const all = [...markup.matchAll(/ style="([^"]*)"/g)];
  return all[index]?.[1] ?? "";
}

function countNeedle(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

describe("viewport-math", () => {
  it("clampScale：区间内外与 NaN 传播", () => {
    expect(clampScale(0.05)).toBe(0.1);
    expect(clampScale(10)).toBe(4);
    expect(clampScale(-3)).toBe(0.1);
    expect(clampScale(1)).toBe(1);
    expect(clampScale(0.1)).toBe(0.1);
    expect(clampScale(4)).toBe(4);
    // NaN 不许悄悄落到边界值上：那样视口会跳回 10%，看不出是谁算错的
    expect(Number.isNaN(clampScale(Number.NaN))).toBe(true);
  });

  it("zoomAt：指针下的画布坐标前后相等，且 offset 是算得出的那几个字面量", () => {
    const cases = [
      { name: "放大", scale: 1, offset: { x: 0, y: 0 }, pointer: { x: 100, y: 50 }, next: 2 },
      { name: "缩小", scale: 2, offset: { x: -100, y: -50 }, pointer: { x: 100, y: 50 }, next: 1 },
      { name: "越界夹取", scale: 1, offset: { x: 10, y: 20 }, pointer: { x: 210, y: 120 }, next: 10 },
    ];

    for (const item of cases) {
      const before = screenToCanvas(item.pointer, { scale: item.scale, offset: item.offset });
      const after = zoomAt(item.scale, item.offset, item.pointer, item.next);
      const afterPoint = screenToCanvas(item.pointer, after);

      expect(Math.abs(afterPoint.x - before.x), `${item.name}：横向锚点动了`).toBeLessThan(1e-9);
      expect(Math.abs(afterPoint.y - before.y), `${item.name}：纵向锚点动了`).toBeLessThan(1e-9);
      // 反向也要闭合：锚点按新倍率送回指针位置
      const back = canvasToScreen(before, after);
      expect(Math.abs(back.x - item.pointer.x), `${item.name}：反算不回指针`).toBeLessThan(1e-9);
      expect(Math.abs(back.y - item.pointer.y), `${item.name}：反算不回指针`).toBeLessThan(1e-9);
    }

    // 上面全是"前后一致"，一个自洽但错误的公式也能过；这里把数值钉死
    expect(zoomAt(1, { x: 0, y: 0 }, { x: 100, y: 50 }, 2)).toEqual({
      scale: 2,
      offset: { x: -100, y: -50 },
    });
    expect(zoomAt(2, { x: -100, y: -50 }, { x: 100, y: 50 }, 1)).toEqual({
      scale: 1,
      offset: { x: 0, y: 0 },
    });
    // 越界的 nextScale 在函数内部夹取，返回的就是实际倍率，宿主直接用
    expect(zoomAt(1, { x: 10, y: 20 }, { x: 210, y: 120 }, 10)).toEqual({
      scale: 4,
      offset: { x: -590, y: -280 },
    });
    expect(zoomAt(1, { x: 0, y: 0 }, { x: 100, y: 0 }, 0.01)).toEqual({
      scale: 0.1,
      offset: { x: 90, y: 0 },
    });
  });

  it("fitScale：contain 且留 padding，2:1 容器装 16:9 画布由高度受限", () => {
    // box 1716×858 恰好 2:1，canvas 1600×900 是 16:9
    //   横 (1716-48)/1600 = 1.0425，纵 (858-48)/900 = 0.9 → 取小的 0.9
    expect(fitScale(1600, 900, 1716, 858)).toBe(0.9);
    // 容器换成窄的：横向 (1392-48)/1600 = 0.84 成为限制项
    expect(fitScale(1600, 900, 1392, 2000)).toBe(0.84);
    // padding 显式给 0：横 1920/1600 = 1.2，纵 1080/900 = 1.2
    expect(fitScale(1600, 900, 1920, 1080, 0)).toBe(1.2);
    // 容器比两侧留白还窄 → 负倍率不行，夹到下限
    expect(fitScale(1600, 900, 40, 30)).toBe(0.1);
    // 巨大容器 → 夹到上限，不会把画布拉到 800%
    expect(fitScale(1600, 900, 40000, 40000)).toBe(4);
    // contain 的两条上界都成立（不是 cover 那种只保证铺满）
    const fitted = fitScale(1600, 900, 1716, 858);
    expect(fitted * 1600).toBeLessThanOrEqual(1716 - 48);
    expect(fitted * 900).toBeLessThanOrEqual(858 - 48);
  });

  it("gridStep：屏幕间距不足 4px 返回 null", () => {
    expect(gridStep(0.1, 10)).toBeNull();
    expect(gridStep(4, 10)).toBe(40);
    expect(gridStep(1, 10)).toBe(10);
    // 4px 是含边界的：正好 4px 还看得见
    expect(gridStep(0.4, 10)).toBe(4);
    expect(gridStep(0.39, 10)).toBeNull();
    expect(gridStep(0.1, 50)).toBe(5);
    expect(gridStep(0.07, 50)).toBeNull();
    // 非有限值不许把 NaNpx 写进 CSS：那会让整条 background-image 失效
    expect(gridStep(Number.NaN, 10)).toBeNull();
    expect(gridStep(Number.POSITIVE_INFINITY, 0)).toBeNull();
  });
});

describe("Viewport SSR", () => {
  it("transform 走 translate/scale，transform-origin 0 0，宽高不承载缩放", () => {
    const markup = renderToStaticMarkup(
      <Viewport canvasW={1600} canvasH={900} scale={2} offset={{ x: 120, y: 40 }}>
        <span data-role="probe-child" />
      </Viewport>,
    );

    const frame = styleOf(markup, 0);
    const surface = styleOf(markup, 1);
    expect(frame).toContain("position:relative");
    expect(frame).toContain("overflow:hidden");
    // 外框跟随宿主，不写死画布尺寸
    expect(frame).toContain("width:100%");
    expect(frame).toContain("height:100%");

    expect(surface).toContain("transform:translate(120px, 40px) scale(2)");
    expect(surface).toContain("transform-origin:0 0");
    // 关键：布局尺寸始终是画布尺寸，缩放只由 transform 承担
    expect(surface).toContain("width:1600px");
    expect(surface).toContain("height:900px");
    expect(surface).not.toContain("3200px");
    expect(surface).not.toContain("1800px");

    // children 落在内层画布面上，不是外框
    expect(markup).toMatch(/ui-viewport-surface"[^>]*><span data-role="probe-child"/);
    expect(markup).toContain('data-role="ui-viewport"');
    expect(markup).toContain('data-scale="2"');
    // 没开网格就不该有任何渐变层
    expect(frame).not.toContain("repeating-linear-gradient");
  });

  it("网格两层 repeating-linear-gradient：主 50 次 10，密到看不见就不画", () => {
    const zoomed = renderToStaticMarkup(
      <Viewport canvasW={1600} canvasH={900} scale={2} offset={{ x: 120, y: 40 }} grid />,
    );
    const frame = styleOf(zoomed, 0);
    // 屏幕间距 = 画布间距 × 倍率：主 100px、次 20px
    expect(countNeedle(frame, "repeating-linear-gradient(")).toBe(2);
    expect(frame).toContain("repeating-linear-gradient(to right,");
    expect(frame).toContain("repeating-linear-gradient(to bottom,");
    expect(frame).toContain("var(--color-grid-major) 0px calc(0px + var(--border-width))");
    expect(frame).toContain("var(--color-grid-minor) 20px calc(20px + var(--border-width))");
    expect(frame).toContain("var(--color-grid-minor) 80px calc(80px + var(--border-width))");
    // 一个周期到 100px 收尾，100px 处不再重复画主线
    expect(frame).toContain("transparent calc(80px + var(--border-width)) 100px");
    expect(frame).not.toContain("var(--color-grid-major) 100px");
    // 网格跟着画布原点走
    expect(frame).toContain("background-position:120px 40px");
    // 色值只走令牌，本文件不出现色值字面量
    expect(frame).not.toMatch(/#[0-9a-fA-F]{3,8}/);

    // 次线密到 4px 以下只保留主线（0.1 × 10 = 1px → null）
    const majorOnly = renderToStaticMarkup(
      <Viewport canvasW={1600} canvasH={900} scale={0.1} offset={{ x: 0, y: 0 }} grid />,
    );
    const majorStyle = styleOf(majorOnly, 0);
    expect(countNeedle(majorStyle, "repeating-linear-gradient(")).toBe(2);
    expect(majorStyle).toContain("var(--color-grid-major) 0px");
    // 周期收敛到 5px（50 × 0.1）：一个周期内只有一条主线，两层各一份
    expect(countNeedle(majorStyle, "transparent calc(0px + var(--border-width)) 5px")).toBe(2);
    expect(majorStyle).not.toContain("var(--color-grid-minor)");

    // 主线也不可见时整族不画，而不是画一片灰
    const none = renderToStaticMarkup(
      <Viewport canvasW={1600} canvasH={900} scale={0.07} offset={{ x: 0, y: 0 }} grid />,
    );
    expect(styleOf(none, 0)).not.toContain("background-image");

    // 默认不画网格
    const bare = renderToStaticMarkup(
      <Viewport canvasW={1600} canvasH={900} scale={2} offset={{ x: 0, y: 0 }} />,
    );
    expect(styleOf(bare, 0)).not.toContain("background-image");
    expect(bare).not.toContain("ui-viewport--grid");
  });

  it("目录边界：手势、store、渲染层都不许出现在这里", () => {
    const here = new URL("./", import.meta.url);
    const sources = readdirSync(here)
      .filter((name) => /\.tsx?$/.test(name) && !name.includes(".test."))
      .map((name) => fileURLToPath(new URL(name, here)));
    // 用例本身也要扫进来？不：测试里的字符串是断言文案，不是产物
    expect(sources.length).toBe(2);

    const banned =
      /onWheel|onPointer|onMouse|onTouch|addEventListener|useEffect|useState|@repo\/(renderer|element-spec|editor-core|data)|window\.|document\./;
    for (const file of sources) {
      const source = readFileSync(file, "utf8");
      expect(banned.test(source), `${file} 里出现了手势 / store / 渲染层依赖，T18 只管摆位`).toBe(
        false,
      );
    }
  });
});
