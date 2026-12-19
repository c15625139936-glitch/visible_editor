/**
 * 交互层合同（T19 验收 1–5）。
 *
 * 期望值全部字面量（40 号规则「断言纪律」）：0.0260416666 / 0.0462962962 / 2 / 0.5
 * 这些数是人手算出来的，不从被测模块取常量，也不在断言里重写一遍除法。
 *
 * 环境是 Node，没有真 DOM：拖动路径靠 hit-test 的纯函数覆盖（beginDrag / dragStep），
 * 整串手势靠 drag-state 的拖动状态机覆盖（pointerDownOnElement / pointerMoveWithDrag /
 * pointerUpFromDrag）——locked 那条拦截要的是「点一下再拖动，onSelect 一次、
 * onTransformChange 零次」这种调用次数结论，靠读组件源码断不出来。
 * 组件里只剩"把 pointer 事件喂给状态机、把结果交给宿主"这一层皮。
 */
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "@repo/element-spec";
import { resolveScene, type SceneSnapshot } from "@repo/engine";
import { Canvas as CanvasSchema, Scene as SceneSchema } from "@repo/schema";
import type { Canvas, Scene } from "@repo/schema";
import type { RenderSnapshot } from "@repo/renderer";
import { ElementLayer } from "./ElementLayer";
import { SelectionBox } from "./SelectionBox";
import {
  beginDrag,
  clamp01,
  dragStep,
  screenDeltaToRelative,
  type RelativeDelta,
} from "./hit-test";
import {
  pointerDownOnElement,
  pointerMoveWithDrag,
  pointerUpFromDrag,
  type DragBox,
  type DragTarget,
  type PointerHost,
} from "./drag-state";

/**
 * 画布与场景都过 schema 造：默认值会把缺省项补齐，
 * 测试文件里因此不出现色值字面量（本目录的 grep 门禁连用例一起干净）。
 */
const CANVAS: Canvas = CanvasSchema.parse({ width: 1920, height: 1080 });

/**  fixture：a / b 在 t=1000 可见（默认区间 0–3000），c 从 2000 才出现 */
function buildScene(): Scene {
  return SceneSchema.parse({
    id: "scene-1",
    name: "交互层用例",
    duration: 4000,
    elements: [
      // 位置 480 / 405，尺寸 960 / 480：高度按画布宽算（0.25 × 1920），不是按画布高（270）
      createElement(
        "text",
        { transform: { x: 0.25, y: 0.375, width: 0.5, height: 0.25 } },
        { id: "el-a" },
      ),
      createElement(
        "shape",
        { transform: { x: 0.5, y: 0.5, width: 0.1, height: 0.2 } },
        { id: "el-b" },
      ),
      createElement("text", { timing: { start: 2000, duration: 1000 } }, { id: "el-c" }),
    ],
  });
}

/** 取 SSR 产物里所有 div 的开标签（属性串 + style），按出现顺序 */
function divTags(markup: string): { attrs: string; style: string }[] {
  return [...markup.matchAll(/<div\b([^>]*)>/g)].map((match) => {
    const attrs = match[1] ?? "";
    return { attrs, style: / style="([^"]*)"/.exec(attrs)?.[1] ?? "" };
  });
}

function divsWithRole(markup: string, role: string): { attrs: string; style: string }[] {
  return divTags(markup).filter((tag) => tag.attrs.includes(`data-role="${role}"`));
}

function attrOf(attrs: string, name: string): string {
  return new RegExp(`${name}="([^"]*)"`).exec(attrs)?.[1] ?? "";
}

function strokes(markup: string): string[] {
  return [...markup.matchAll(/ stroke-width="([^"]*)"/g)].map((match) => match[1] ?? "");
}

describe("hit-test 纯换算", () => {
  it("screenDeltaToRelative：x 除画布宽、y 除画布高（CHG-013 两套归一）", () => {
    const metrics = { canvasW: 1920, canvasH: 1080, scale: 2 };
    const moved = screenDeltaToRelative(100, 100, metrics);
    //   100 / (1920 · 2) = 0.0260416666…
    //   100 / (1080 · 2) = 0.0462962962…
    expect(moved.dx).toBeCloseTo(0.0260416666, 9);
    expect(moved.dy).toBeCloseTo(0.0462962962, 9);
    // 同样 100 屏幕 px 在两轴上不是同一个相对值：比值恰是画布宽高比的倒数 1080/1920
    expect(moved.dx / moved.dy).toBeCloseTo(0.5625, 9);
    // 倍率 1 时回到"画布 px / 画布边长"
    expect(screenDeltaToRelative(192, 108, { canvasW: 1920, canvasH: 1080, scale: 1 })).toEqual({
      dx: 0.1,
      dy: 0.1,
    });
    // 反向拖动是负增量，不被夹
    expect(screenDeltaToRelative(-100, -100, metrics).dx).toBeCloseTo(-0.0260416666, 9);
  });

  it("clamp01 把相对值夹回 0–1", () => {
    expect(clamp01(-0.2)).toBe(0);
    expect(clamp01(1.4)).toBe(1);
    expect(clamp01(0)).toBe(0);
    expect(clamp01(1)).toBe(1);
    expect(clamp01(0.25)).toBe(0.25);
  });

  it("dragStep：连续两步的增量相加等于总位移", () => {
    const metrics = { canvasW: 1920, canvasH: 1080, scale: 2 };
    const first = dragStep(beginDrag(500, 300), 600, 340, metrics);
    expect(first.delta.dx).toBeCloseTo(0.0260416666, 9);
    expect(first.delta.dy).toBeCloseTo(0.0185185185, 9);
    expect(first.anchor).toEqual({ clientX: 600, clientY: 340 });

    const second = dragStep(first.anchor, 570, 322, metrics);
    expect(second.delta.dx).toBe(-0.0078125);
    expect(second.delta.dy).toBeCloseTo(-0.0083333333, 9);
    // 两步之和 = 500 → 570 的总位移
    expect(first.delta.dx + second.delta.dx).toBeCloseTo(0.0182291667, 9);
  });
});

describe("ElementLayer SSR", () => {
  it("绘制只有一棵 SceneRenderer，命中容器空壳、绝对定位、顺序同 snapshot", () => {
    const scene = buildScene();
    const snapshot: SceneSnapshot = resolveScene(scene, 1000);
    const markup = renderToStaticMarkup(
      <ElementLayer
        scene={scene}
        snapshot={snapshot}
        canvas={CANVAS}
        scale={2}
        selectedId={null}
        onSelect={() => undefined}
      />,
    );

    const hits = divsWithRole(markup, "ui-element-hit");
    // el-c 此刻不可见：既不画也不给命中盒
    expect(hits.map((tag) => attrOf(tag.attrs, "data-element-id"))).toEqual(["el-a", "el-b"]);
    for (const hit of hits) {
      expect(hit.style).toContain("position:absolute");
      // 空壳：命中盒里没有任何内容，元素画面只在 SceneRenderer 那一棵树里
      expect(hit.style).not.toContain("z-index");
    }
    const first = hits[0];
    const second = hits[1];
    expect(first?.style).toContain("left:480px");
    expect(first?.style).toContain("top:405px");
    expect(first?.style).toContain("width:960px");
    // 高 480 = 0.25 · 1920（画布宽），不是 0.25 · 1080 = 270
    expect(first?.style).toContain("height:480px");
    expect(first?.style).not.toContain("270px");
    expect(second?.style).toContain("left:960px");
    expect(second?.style).toContain("top:540px");
    expect(second?.style).toContain("width:192px");
    expect(second?.style).toContain("height:384px");

    // 命中盒是空 div，绘制树只有一棵
    expect(divsWithRole(markup, "scene")).toHaveLength(1);
    expect(divsWithRole(markup, "element")).toHaveLength(2);
    expect(divsWithRole(markup, "ui-element-layer")).toHaveLength(1);
  });

  it("scale 只乘一次：SceneRenderer 收到的还是 1，缩放由视口 transform 承担", () => {
    const scene = buildScene();
    const snapshot: SceneSnapshot = resolveScene(scene, 1000);
    const markup = renderToStaticMarkup(
      <ElementLayer
        scene={scene}
        snapshot={snapshot}
        canvas={CANVAS}
        scale={2}
        selectedId="el-a"
        onSelect={() => undefined}
        onTransformChange={() => undefined}
      />,
    );
    const sceneTag = divsWithRole(markup, "scene")[0];
    expect(sceneTag?.style).toContain("width:1920px");
    expect(sceneTag?.style).toContain("height:1080px");
    expect(sceneTag?.style).not.toContain("scale(");

    // 选中框挂在同一个层里，位置取自被选中元素的矩形
    const box = divsWithRole(markup, "ui-selection-box")[0];
    expect(box?.style).toContain("position:absolute");
    expect(box?.style).toContain("left:480px");
    expect(box?.style).toContain("top:405px");
    // scale 2 → 线宽 0.5
    expect(strokes(markup).includes("0.5")).toBe(true);
  });

  it("选中元素不在可见集合里就不画框", () => {
    const scene = buildScene();
    const snapshot: SceneSnapshot = resolveScene(scene, 1000);
    const markup = renderToStaticMarkup(
      <ElementLayer scene={scene} snapshot={snapshot} canvas={CANVAS} scale={1} selectedId="el-c" />,
    );
    // el-c 不可见 → 没有选中框
    expect(divsWithRole(markup, "ui-selection-box")).toHaveLength(0);
    expect(divsWithRole(markup, "ui-element-hit")).toHaveLength(2);
  });

  it("engine 的 SceneSnapshot 结构与 renderer 的 RenderSnapshot 兼容", () => {
    const scene = buildScene();
    const resolved: SceneSnapshot = resolveScene(scene, 0);
    // 这行赋值就是跨包合同：结构不合拍时 tsc 先红，不用等到运行时
    const asRender: RenderSnapshot = resolved;
    const snapshot: RenderSnapshot = {
      ...asRender,
      elements: asRender.elements.map((item, index) =>
        index === 2 ? { ...item, visible: true } : item,
      ),
    };
    const markup = renderToStaticMarkup(
      <ElementLayer scene={scene} snapshot={snapshot} canvas={CANVAS} scale={1} selectedId={null} />,
    );
    // 手改快照后可见集合跟着变，顺序仍按 snapshot
    expect(
      divsWithRole(markup, "ui-element-hit").map((tag) => attrOf(tag.attrs, "data-element-id")),
    ).toEqual(["el-a", "el-b", "el-c"]);
  });
});

describe("拖动状态机与 locked 拦截", () => {
  /** 度量与上面的用例同一组数：增量的期望值能直接复用 0.0260416666 那一串手算结果 */
  const METRICS = { canvasW: 1920, canvasH: 1080, scale: 2 };

  /** 一串手势的记录仪：没有 DOM，pointer 事件就是 clientX / clientY 两个数 */
  function dragSpy(): {
    host: PointerHost;
    box: DragBox;
    selected: string[];
    changes: { id: string; delta: RelativeDelta }[];
  } {
    const selected: string[] = [];
    const changes: { id: string; delta: RelativeDelta }[] = [];
    const box: DragBox = { current: null };
    const host: PointerHost = {
      metrics: METRICS,
      onSelect: (id) => {
        selected.push(id);
      },
      onTransformChange: (id, delta) => {
        changes.push({ id, delta });
      },
    };
    return { host, box, selected, changes };
  }

  /** 按 id 取拖动目标：取不到直接抛，免得后面的断言对着 undefined 空跑 */
  function targetOf(targets: DragTarget[], id: string): DragTarget {
    const found = targets.find((item) => item.id === id);
    if (found === undefined) throw new Error(`fixture 里没有可见元素 ${id}`);
    return found;
  }

  /** 一个锁定、一个未锁，同一时刻都可见：两条用例跑的是完全相同的坐标 */
  function buildLockScene(): {
    scene: Scene;
    snapshot: RenderSnapshot;
    frozen: DragTarget;
    loose: DragTarget;
  } {
    const scene = SceneSchema.parse({
      id: "scene-lock",
      name: "锁定用例",
      duration: 4000,
      elements: [
        createElement("text", { locked: true }, { id: "el-frozen" }),
        createElement("shape", { locked: false }, { id: "el-loose" }),
      ],
    });
    const resolved: SceneSnapshot = resolveScene(scene, 1000);
    // fixture 自己先对表：locked 没走通 schema / engine 时就红在这里，
    // 不让下面的手势断言拿一份假数据空跑。
    expect(resolved.elements.map((item) => item.visible)).toEqual([true, true]);
    const targets: DragTarget[] = resolved.elements.map((item) => ({
      id: item.element.id,
      locked: item.element.locked,
    }));
    expect(targets).toEqual([
      { id: "el-frozen", locked: true },
      { id: "el-loose", locked: false },
    ]);
    return {
      scene,
      snapshot: resolved,
      frozen: targetOf(targets, "el-frozen"),
      loose: targetOf(targets, "el-loose"),
    };
  }

  it("locked 元素 down → move → move → up：只选中一次，增量一次不发", () => {
    const { scene, snapshot, frozen } = buildLockScene();
    const { host, box, selected, changes } = dragSpy();

    pointerDownOnElement(host, box, frozen, { clientX: 500, clientY: 300 });
    // 起始帧记没记当场留证：拦截发生在 down，而不是「down 记下、move 里再拦」
    const anchorAtDown = box.current;
    pointerMoveWithDrag(host, box, { clientX: 600, clientY: 340 });
    pointerMoveWithDrag(host, box, { clientX: 570, clientY: 322 });
    pointerUpFromDrag(box);

    expect(selected).toEqual(["el-frozen"]);
    expect(changes, "锁定元素的一次拖动都不该送到宿主").toEqual([]);
    expect(anchorAtDown, "locked 元素不该记下起始帧").toBeNull();

    // 锁只拦「改」：命中盒与选中框照旧，也不给 locked 加任何外观
    const markup = renderToStaticMarkup(
      <ElementLayer
        scene={scene}
        snapshot={snapshot}
        canvas={CANVAS}
        scale={2}
        selectedId="el-frozen"
        onSelect={() => undefined}
        onTransformChange={() => undefined}
      />,
    );
    expect(divsWithRole(markup, "ui-element-hit")).toHaveLength(2);
    expect(divsWithRole(markup, "ui-selection-box")).toHaveLength(1);
    for (const hit of divsWithRole(markup, "ui-element-hit")) {
      expect(hit.style).not.toContain("cursor");
    }
    // 不画锁标、不打 data-locked：CHG-023 只裁定了拦「改」，锁定外观没登记过任务，
    // 想加得先有条目，不在这里顺手选一个样式。
    expect(markup).not.toMatch(/locked|锁/);

    // 组件 → 状态机的那一段接线，SSR 里看不见（没有 DOM 就发不出真 pointer 事件），
    // 只能用源码钉住：这不是行为用例，是接线门禁。
    const layerSource = readFileSync(
      fileURLToPath(new URL("./ElementLayer.tsx", import.meta.url)),
      "utf8",
    );
    expect(layerSource, "命中项的 locked 该从 snapshot 取").toMatch(
      /locked:\s*[A-Za-z_$][\w$.]*\s*[,}]/,
    );
    expect(layerSource).toContain("pointerDownOnElement(host, dragRef, item, event)");
    // 只给真起拖了的元素捕获指针，锁定元素的 move / up 不绕这一圈
    expect(layerSource).toContain("if (dragRef.current !== null)");
    // 反向：不许把 locked 写死成布尔字面量。正向只匹配属性名，不锁死取值来源，
    // 上游改字段名（element.locked → element.isLocked）不应当在这里误报。
    expect(layerSource).not.toMatch(/locked:\s*(?:false|true)\b/);
  });

  it("同一串手势落在未锁定元素上必须发增量（否则「永远不拖」也能过）", () => {
    const { loose } = buildLockScene();
    const { host, box, selected, changes } = dragSpy();

    pointerDownOnElement(host, box, loose, { clientX: 500, clientY: 300 });
    expect(box.current).toEqual({ id: "el-loose", anchor: { clientX: 500, clientY: 300 } });

    pointerMoveWithDrag(host, box, { clientX: 600, clientY: 340 });
    expect(changes).toHaveLength(1);
    expect(changes[0]?.id).toBe("el-loose");
    expect(changes[0]?.delta.dx).toBeCloseTo(0.0260416666, 9);
    expect(changes[0]?.delta.dy).toBeCloseTo(0.0185185185, 9);

    // 采样点跟着前移：第二步是反向的一小段
    pointerMoveWithDrag(host, box, { clientX: 570, clientY: 322 });
    expect(changes).toHaveLength(2);
    expect(changes[1]?.delta.dx).toBe(-0.0078125);
    expect(changes[1]?.delta.dy).toBeCloseTo(-0.0083333333, 9);

    pointerUpFromDrag(box);
    expect(box.current).toBeNull();
    pointerMoveWithDrag(host, box, { clientX: 900, clientY: 900 });
    // 松手之后的移动不再补发增量
    expect(changes).toHaveLength(2);
    expect(selected).toEqual(["el-loose"]);
  });
});

describe("SelectionBox", () => {
  const RECT = { left: 100, top: 50, width: 400, height: 200, rotation: 0 };

  it("线宽 1 / scale：0.5 倍时 2，2 倍时 0.5", () => {
    const zoomedOut = renderToStaticMarkup(<SelectionBox rect={RECT} scale={0.5} />);
    // 1 条轮廓 + 8 个手柄，全部同一个线宽
    expect(strokes(zoomedOut)).toEqual(Array.from({ length: 9 }, () => "2"));

    const zoomedIn = renderToStaticMarkup(<SelectionBox rect={RECT} scale={2} />);
    expect(strokes(zoomedIn)).toEqual(Array.from({ length: 9 }, () => "0.5"));

    const actual = renderToStaticMarkup(<SelectionBox rect={RECT} scale={1} />);
    expect(strokes(actual)).toEqual(Array.from({ length: 9 }, () => "1"));
  });

  it("8 个矩形手柄骑在四角与四边中点上", () => {
    const markup = renderToStaticMarkup(<SelectionBox rect={RECT} scale={1} />);
    const handles = [...markup.matchAll(/<rect\b([^>]*)>/g)]
      .map((match) => match[1] ?? "")
      .filter((attrs) => attrs.includes('data-role="ui-selection-handle"'));
    expect(handles).toHaveLength(8);
    // 边长 8（屏幕 px）÷ 倍率 1 = 8，中心落在锚点上，所以左上角是 -4
    expect(handles[0]).toContain('x="-4"');
    expect(handles[0]).toContain('y="-4"');
    expect(handles[0]).toContain('width="8"');
    expect(handles[2]).toContain('x="396"');
    expect(handles[5]).toContain('x="196"');
    expect(handles[5]).toContain('y="196"');
    expect(handles[7]).toContain('x="-4"');
    expect(handles[7]).toContain('y="96"');
    // 轮廓与手柄都不带填充色值字面量，只引用令牌
    expect(markup).toContain('stroke="var(--color-accent)"');
    expect(markup).not.toMatch(/#[0-9a-fA-F]{3,8}/);
    // 不做旋转手柄：只有 8 个锚点
    expect(handles).toHaveLength(8);
  });

  it("旋转元素选中框跟着转，未旋转时不写 transform", () => {
    const turned = renderToStaticMarkup(
      <SelectionBox rect={{ ...RECT, rotation: 30 }} scale={1} />,
    );
    expect(divsWithRole(turned, "ui-selection-box")[0]?.style).toContain("transform:rotate(30deg)");
    const flat = renderToStaticMarkup(<SelectionBox rect={RECT} scale={1} />);
    expect(divsWithRole(flat, "ui-selection-box")[0]?.style).not.toContain("rotate(");
  });
});

describe("目录边界", () => {
  const srcRoot = fileURLToPath(new URL("..", import.meta.url));
  const canvasDir = fileURLToPath(new URL("./", import.meta.url));

  function sourcesIn(dir: string): string[] {
    return readdirSync(dir)
      .filter((name) => /\.tsx?$/.test(name) && !name.includes(".test."))
      .map((name) => `${dir}/${name}`);
  }

  it("canvas 目录不出现元素样式：绘制属于 renderer", () => {
    const sources = sourcesIn(canvasDir);
    // 先确认扫到了东西，空目录会让这条门禁永远绿
    // T52 起 canvas 目录多了 crop.ts（纯几何，不含样式字面量），故 8
    expect(sources.length).toBe(8);
    const banned: readonly { label: string; pattern: RegExp }[] = [
      { label: "色值字面量", pattern: /#[0-9a-fA-F]{3,8}/ },
      { label: "color 声明", pattern: /\bcolor\s*:/ },
      { label: "背景声明", pattern: /\bbackground[A-Za-z]*\s*:/ },
      { label: "字体声明", pattern: /\bfont[A-Za-z]*\s*:/ },
      { label: "圆角声明", pattern: /\bborder[A-Za-z]*\s*:/ },
      { label: "对齐声明", pattern: /\btext-align\s*:/i },
    ];
    for (const file of sources) {
      const source = readFileSync(file, "utf8");
      for (const item of banned) {
        expect(item.pattern.test(source), `${file} 出现了${item.label}：交互层不该画元素`).toBe(false);
      }
    }
  });

  it("全包不出现按元素种类的相等比较", () => {
    const files = [
      ...sourcesIn(srcRoot),
      ...sourcesIn(`${srcRoot}/canvas`),
      ...sourcesIn(`${srcRoot}/inspector`),
      ...sourcesIn(`${srcRoot}/viewport`),
    ];
    expect(files.length).toBeGreaterThanOrEqual(6);
    const pattern = /\btype\s*===/;
    for (const file of files) {
      const source = readFileSync(file, "utf8");
      expect(pattern.test(source), `${file} 里出现了种类分支，字段与绘制都该由 spec 驱动`).toBe(false);
    }
  });

  it("交互层不碰 store、不自求时间、不引第二个渲染实现", () => {
    const banned: readonly { label: string; pattern: RegExp }[] = [
      { label: "store 依赖", pattern: /@repo\/(editor-core|data)/ },
      { label: "时间求解", pattern: /@repo\/engine/ },
      { label: "浏览器全局", pattern: /\b(window|document|localStorage)\./ },
      { label: "自建绘制", pattern: /registerElementRenderer|getElementRenderer/ },
    ];
    const sources = sourcesIn(canvasDir);
    for (const file of sources) {
      const source = readFileSync(file, "utf8");
      for (const item of banned) {
        expect(item.pattern.test(source), `${file} 出现了${item.label}`).toBe(false);
      }
    }
    // 反向：委托必须真的发生
    const layer = readFileSync(`${canvasDir}/ElementLayer.tsx`, "utf8");
    expect(layer).toContain("@repo/renderer");
    expect(layer).toContain("<SceneRenderer");
    expect(layer).toContain("toPixelRect");
  });
});
