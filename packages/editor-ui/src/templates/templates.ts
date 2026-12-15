/**
 * 内置模板六套（T43-a）。
 *
 * 定位：模板是**新作品的起点**，不是「排版样本」——每套必须自带一条真动画轨，
 * 让「新建即得可用作品」在时间轴上也有东西可动（顺带每次新建都把 T26-c1 的
 * `animation.add` 数据面走一遍）。
 *
 * 三条硬纪律（与 templates.test.ts 的巡检同源）：
 * 1. **元素一律走 `createElement`**（X04）：spec 默认实例 + 深一层合并 + `Element.safeParse`。
 *    手写对象会绕过 `TextStyle` / `ShapeStyle` 默认值，schema 一升级就静默缺字段。
 * 2. **id 不做重映射**：新建 = 整份 doc 取代当前 doc，模板内 id 只需**文档内**唯一
 *    （`Scene.superRefine` 只查场景内重复）。重映射是「插入模板到当前文档」才需要的
 *    东西（`duplicateElementIds`），属 T43-d，本刀不碰。
 * 3. **零色值字面量**（沿用 A6 令牌纪律）：填充、字色、背景一律交给 schema 默认值，
 *    模板只表达「结构 + 排版 + 动画」。
 *
 * 画布统一 1280×720：与 fixture 同级，屏幕几何表（84 §4 / 85 §8）可直接复用。
 */
import { parseDoc, SCHEMA_VERSION } from "@repo/schema";
import type { AnimatableProperty, AnimationTrack, Doc, Element } from "@repo/schema";
import { createElement } from "@repo/element-spec";

export type TemplateId =
  | "tpl-opening"
  | "tpl-product"
  | "tpl-compare"
  | "tpl-steps"
  | "tpl-countdown"
  | "tpl-outro";

export interface TemplateDefinition {
  readonly id: TemplateId;
  readonly name: string;
  readonly summary: string;
  readonly doc: Doc;
}

const CANVAS = { width: 1280, height: 720 } as const;

type Box = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};
type ShapeKind = "rect" | "ellipse" | "line";
type TextStylePatch = {
  readonly fontSize: number;
  readonly fontWeight?: 400 | 500 | 600 | 700;
  readonly align?: "left" | "center" | "right";
};

/** 文字元素：恒占满整个场景（timing 与场景等长，编辑画布取 localT=0 可见） */
function text(
  id: string,
  content: string,
  box: Box,
  style: TextStylePatch,
  zIndex: number,
  duration: number,
): Element {
  return createElement(
    "text",
    { text: content, transform: box, opacity: 1, zIndex, timing: { start: 0, duration }, style },
    { id },
  );
}

function shape(
  id: string,
  kind: ShapeKind,
  box: Box,
  zIndex: number,
  duration: number,
  radius = 0,
): Element {
  return createElement(
    "shape",
    { shape: kind, radius, transform: box, opacity: 1, zIndex, timing: { start: 0, duration } },
    { id },
  );
}

/** 一条轨：帧用 [时刻ms, 值] 的短写法，easing 统一 linear（模板不预设缓动口味） */
function track(
  targetId: string,
  property: AnimatableProperty,
  frames: readonly (readonly [number, number])[],
): AnimationTrack {
  return {
    targetId,
    property,
    keyframes: frames.map(([t, value]) => ({ t, value, easing: "linear" as const })),
  };
}

function buildDoc(id: string, title: string, scenes: readonly unknown[]): Doc {
  return parseDoc({ version: SCHEMA_VERSION, id, title, canvas: CANVAS, scenes });
}

// ---------- 1 开场标题 ----------
function openingDoc(): Doc {
  const D = 5000;
  return buildDoc("doc-tpl-opening", "开场标题", [
    {
      id: "scene-opening",
      name: "开场",
      duration: D,
      elements: [
        text("intro-title", "在这里写你的标题", { x: 0.08, y: 0.26, width: 0.84, height: 0.24 }, { fontSize: 72, fontWeight: 700, align: "center" }, 2, D),
        text("intro-sub", "一句话说清你要讲什么", { x: 0.08, y: 0.54, width: 0.84, height: 0.1 }, { fontSize: 28, align: "center" }, 2, D),
        shape("intro-rule", "line", { x: 0.35, y: 0.52, width: 0.3, height: 0.006 }, 1, D),
      ],
      animations: [
        track("intro-title", "scale", [[0, 0.92], [600, 1]]),
        track("intro-rule", "width", [[0, 0.06], [500, 0.3]]),
        track("intro-sub", "opacity", [[0, 0], [700, 1]]),
      ],
    },
  ]);
}

// ---------- 2 产品三卖点 ----------
function productDoc(): Doc {
  const D = 5000;
  const CARD_X = [0.06, 0.37, 0.68] as const;
  const items = ["卖点一", "卖点二", "卖点三"] as const;
  return buildDoc("doc-tpl-product", "产品三卖点", [
    {
      id: "scene-product",
      name: "卖点",
      duration: D,
      elements: [
        text("prod-title", "三个卖点", { x: 0.06, y: 0.08, width: 0.6, height: 0.12 }, { fontSize: 44, fontWeight: 600 }, 2, D),
        ...CARD_X.map((x, i) => shape(`prod-card-${String(i + 1)}`, "rect", { x, y: 0.3, width: 0.26, height: 0.42 }, 0, D, 0.04)),
        ...CARD_X.map((x, i) =>
          text(`prod-item-${String(i + 1)}`, items[i] ?? "", { x, y: 0.34, width: 0.26, height: 0.3 }, { fontSize: 24, align: "center" }, 1, D),
        ),
      ],
      animations: [
        track("prod-item-1", "opacity", [[0, 0], [300, 1]]),
        track("prod-item-2", "opacity", [[0, 0], [600, 1]]),
        track("prod-item-3", "opacity", [[0, 0], [900, 1]]),
      ],
    },
  ]);
}

// ---------- 3 左右对比 ----------
function compareDoc(): Doc {
  const D = 5000;
  return buildDoc("doc-tpl-compare", "左右对比", [
    {
      id: "scene-compare",
      name: "对比",
      duration: D,
      elements: [
        shape("cmp-left", "rect", { x: 0.04, y: 0.16, width: 0.44, height: 0.68 }, 0, D, 0.03),
        shape("cmp-right", "rect", { x: 0.52, y: 0.16, width: 0.44, height: 0.68 }, 0, D, 0.03),
        shape("cmp-mid", "line", { x: 0.5, y: 0.12, width: 0.004, height: 0.76 }, 1, D),
        text("cmp-left-title", "方案 A", { x: 0.06, y: 0.2, width: 0.4, height: 0.1 }, { fontSize: 32, fontWeight: 600, align: "center" }, 2, D),
        text("cmp-right-title", "方案 B", { x: 0.54, y: 0.2, width: 0.4, height: 0.1 }, { fontSize: 32, fontWeight: 600, align: "center" }, 2, D),
      ],
      animations: [
        track("cmp-left-title", "x", [[0, 0.02], [500, 0.06]]),
        track("cmp-right-title", "x", [[0, 0.58], [500, 0.54]]),
      ],
    },
  ]);
}

// ---------- 4 三步流程 ----------
function stepsDoc(): Doc {
  const D = 5000;
  const DOT_X = [0.1, 0.42, 0.74] as const;
  const DESC_X = [0.04, 0.36, 0.68] as const;
  const nums = ["1", "2", "3"] as const;
  const descs = ["第一步做什么", "第二步做什么", "第三步做什么"] as const;
  return buildDoc("doc-tpl-steps", "三步流程", [
    {
      id: "scene-steps",
      name: "步骤",
      duration: D,
      elements: [
        text("step-title", "三步走完", { x: 0.06, y: 0.08, width: 0.6, height: 0.12 }, { fontSize: 44, fontWeight: 600 }, 2, D),
        ...DOT_X.map((x, i) => shape(`step-dot-${String(i + 1)}`, "ellipse", { x, y: 0.2, width: 0.12, height: 0.12 }, 0, D)),
        ...DOT_X.map((x, i) =>
          text(`step-num-${String(i + 1)}`, nums[i] ?? "", { x, y: 0.215, width: 0.12, height: 0.09 }, { fontSize: 36, fontWeight: 600, align: "center" }, 1, D),
        ),
        ...DESC_X.map((x, i) =>
          text(`step-desc-${String(i + 1)}`, descs[i] ?? "", { x, y: 0.38, width: 0.28, height: 0.28 }, { fontSize: 22, align: "center" }, 1, D),
        ),
        shape("step-link-1", "line", { x: 0.22, y: 0.255, width: 0.2, height: 0.004 }, 0, D),
        shape("step-link-2", "line", { x: 0.54, y: 0.255, width: 0.2, height: 0.004 }, 0, D),
      ],
      animations: [
        track("step-desc-1", "opacity", [[0, 0], [300, 1]]),
        track("step-desc-2", "opacity", [[0, 0], [600, 1]]),
        track("step-desc-3", "opacity", [[0, 0], [900, 1]]),
      ],
    },
  ]);
}

// ---------- 5 倒计时（三个 1 秒场景） ----------
function countdownDoc(): Doc {
  const D = 1000;
  const steps = [
    { n: "3", hint: "准备", suffix: "3" },
    { n: "2", hint: "开始", suffix: "2" },
    { n: "1", hint: "出发", suffix: "1" },
  ] as const;
  return buildDoc(
    "doc-tpl-countdown",
    "倒计时",
    steps.map((step) => ({
      id: `scene-countdown-${step.suffix}`,
      name: `倒计时 ${step.n}`,
      duration: D,
      elements: [
        shape(`cd-ring-${step.suffix}`, "ellipse", { x: 0.42, y: 0.36, width: 0.16, height: 0.16 }, 0, D),
        text(`cd-num-${step.suffix}`, step.n, { x: 0.2, y: 0.28, width: 0.6, height: 0.4 }, { fontSize: 160, fontWeight: 700, align: "center" }, 1, D),
        text(`cd-hint-${step.suffix}`, step.hint, { x: 0.2, y: 0.76, width: 0.6, height: 0.1 }, { fontSize: 24, align: "center" }, 1, D),
      ],
      animations: [track(`cd-num-${step.suffix}`, "scale", [[0, 1.2], [300, 1]])],
    })),
  );
}

// ---------- 6 片尾致谢 ----------
function outroDoc(): Doc {
  const D = 5000;
  return buildDoc("doc-tpl-outro", "片尾致谢", [
    {
      id: "scene-outro",
      name: "片尾",
      duration: D,
      elements: [
        shape("outro-band", "rect", { x: 0, y: 0.86, width: 1, height: 0.14 }, 0, D),
        text("outro-title", "谢谢观看", { x: 0.1, y: 0.28, width: 0.8, height: 0.24 }, { fontSize: 80, fontWeight: 700, align: "center" }, 2, D),
        text("outro-sub", "关注 · 收藏 · 转发", { x: 0.1, y: 0.56, width: 0.8, height: 0.1 }, { fontSize: 28, align: "center" }, 2, D),
      ],
      animations: [
        track("outro-title", "opacity", [[0, 0], [1200, 1]]),
        track("outro-sub", "opacity", [[0, 0], [1800, 1]]),
      ],
    },
  ]);
}

/** 六套模板：数组顺序 = 面板展示顺序（开场 → 主体 → 收尾） */
export const TEMPLATES: readonly TemplateDefinition[] = [
  { id: "tpl-opening", name: "开场标题", summary: "大标题 + 副标题 + 一条会伸长的分隔线，够念一句开场白。", doc: openingDoc() },
  { id: "tpl-product", name: "产品三卖点", summary: "一张标题 + 三张卡片，卖点逐条浮现。", doc: productDoc() },
  { id: "tpl-compare", name: "左右对比", summary: "左右两栏 + 中线，两个标题从两侧滑入。", doc: compareDoc() },
  { id: "tpl-steps", name: "三步流程", summary: "三个圆点 + 连接线，说明按 1-2-3 依次出现。", doc: stepsDoc() },
  { id: "tpl-countdown", name: "倒计时", summary: "3-2-1 三个场景，每个 1 秒，数字缩放入场。", doc: countdownDoc() },
  { id: "tpl-outro", name: "片尾致谢", summary: "居中大字 + 底条，两行字依次淡入。", doc: outroDoc() },
];

export const TEMPLATE_IDS: readonly TemplateId[] = TEMPLATES.map((template) => template.id);

export function templateById(id: TemplateId): TemplateDefinition {
  const found = TEMPLATES.find((template) => template.id === id);
  if (found === undefined) throw new Error(`未知模板：${id}`);
  return found;
}

/**
 * 新建作品：只换 `doc.id`，元素 id 原样保留（头注释第 2 条）。
 * 新 id 用 `doc-` + UUID（4 + 36 = 40 字符，`Id` 上限 64、字符集 `[A-Za-z0-9_-]` 通过）。
 */
export function newDocFromTemplate(id: TemplateId): Doc {
  return { ...templateById(id).doc, id: `doc-${crypto.randomUUID()}` };
}
