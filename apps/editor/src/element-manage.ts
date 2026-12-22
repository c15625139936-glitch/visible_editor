/**
 * 元素增删两条（`ELM-01`）：`element.remove` / `element.add`。
 *
 * `AUD-01` 审计里这两条也是"有命令无手势"——而"删不掉画布上的东西"是用户最先撞上的墙。
 * 这一层只产**数据形状**与**判断**，不碰 doc：`element.add` 要一条完整合法的 `TextElement`，
 * 拼错一个字段就是写库失败，所以默认值集中在这里，一处改、全处一致。
 *
 * 两条判断值得单独说：
 * 1. **锁定的元素不删**：`locked` 的语义是"别动它"，删除是比拖动更彻底的"动"。
 *    真删了就撤不回来（用户得先想起来 Ctrl+Z 才行），所以拒绝并指路"先解锁"。
 * 2. **文字不能为空**：`TextElement.text` 是 `min(1)`，新建一条空文字的块等于给文档塞脏数据；
 *    默认给「新文本」，用户直接往上打字就行。
 */
import { LIMITS } from "@repo/schema";
import type { Element, ShapeElement, TextElement } from "@repo/schema";
import type { ElementRemoveCommand } from "@repo/editor-core";

export type RemovePlan = { readonly ok: true } | { readonly ok: false; readonly reason: string };

/** 删除判断：未找到 / 已锁定 / 场景元素数法无妨（删除不会越界） */
export function planElementRemove(input: {
  readonly elements: readonly { readonly id: string; readonly locked: boolean }[];
  readonly elementId: string;
}): RemovePlan {
  const target = input.elements.find((element) => element.id === input.elementId);
  if (target === undefined) return { ok: false, reason: "找不到要删除的元素" };
  if (target.locked) return { ok: false, reason: "元素已锁定，先解锁再删" };
  return { ok: true };
}

export interface NewTextInput {
  readonly sceneId: string;
  readonly elementId: string;
  /** 场景时长：新元素的 timing 铺满整幕，理由是"新建了却只显示一半"比"看不见"更费解 */
  readonly sceneDurationMs: number;
  /** 落在最上层：`zIndex` 取场景现有最大值 +1 */
  readonly elements: readonly { readonly zIndex: number }[];
  /** 字数上限来自 schema；名字超长会写库失败 */
  readonly label?: string | undefined;
}

export type AddPlan = { readonly ok: true; readonly element: TextElement } | { readonly ok: false; readonly reason: string };

export const NEW_TEXT_TEXT = "新文本";

export function planTextElementAdd(input: NewTextInput): AddPlan {
  if (input.elements.length >= LIMITS.elementsPerScene) {
    return {
      ok: false,
      reason: `本场景元素已到上限 ${String(LIMITS.elementsPerScene)}，先删一个再新建`,
    };
  }
  let maxZ = 0;
  for (const element of input.elements) {
    if (element.zIndex > maxZ) maxZ = element.zIndex;
  }
  const label = (input.label ?? NEW_TEXT_TEXT).slice(0, 120);
  return {
    ok: true,
    element: {
      id: input.elementId,
      name: label,
      type: "text",
      text: NEW_TEXT_TEXT,
      transform: { x: 0.1, y: 0.35, width: 0.6, height: 0.25, rotation: 0 },
      opacity: 1,
      hidden: false,
      // 上限是 10000：不断在顶上加能顶到出界，到了就夹住而不是写非法值
      zIndex: Math.min(10000, maxZ + 1),
      locked: false,
      timing: { start: 0, duration: Math.max(1, input.sceneDurationMs) },
      style: {
        fontSize: 40,
        fontFamily: "system-ui",
        fontWeight: 400,
        color: "#111111",
        align: "left",
        lineHeight: 1.4,
        letterSpacing: 0,
      },
    },
  };
}

/** 可新建的三种形状。名字就是面板上的按钮文案，选项少于一屏，不做下拉 */
export type ShapeKind = "rect" | "ellipse" | "line";

export const SHAPE_LABELS: Record<ShapeKind, string> = {
  rect: "矩形",
  ellipse: "椭圆",
  line: "直线",
};

/**
 * 形状的初始几何。三种形状各自一套，理由是"新建出来就该像那个东西"：
 * 矩形/椭圆是 20%×20% 的色块，落在画布中间偏左（右栏面板常驻，靠左不挡视线）；
 * 直线是 60% 宽的一条，高度只留 2%（线本身用 border-top 画，元素高度只是命中区）。
 *
 * 颜色取一个中性的蓝：纯黑在深色画布上像"缺省值"，蓝一眼能看出是"我刚加的东西"，
 * 也方便用户在渐变里先看到一条明显的分界。
 */
const SHAPE_GEOMETRY: Record<ShapeKind, { x: number; y: number; width: number; height: number }> = {
  rect: { x: 0.4, y: 0.4, width: 0.2, height: 0.2 },
  ellipse: { x: 0.4, y: 0.4, width: 0.2, height: 0.2 },
  line: { x: 0.2, y: 0.5, width: 0.6, height: 0.02 },
};

export const SHAPE_FILL = "#3B82F6";

export interface NewShapeInput {
  readonly sceneId: string;
  readonly elementId: string;
  readonly kind: ShapeKind;
  readonly sceneDurationMs: number;
  readonly elements: readonly { readonly zIndex: number }[];
}

export type AddShapePlan =
  | { readonly ok: true; readonly element: ShapeElement }
  | { readonly ok: false; readonly reason: string };

/**
 * 新建形状（`E-06`）。与 `planTextElementAdd` 同一套口径：铺满整幕的 timing、
 * `zIndex` 取场景最大值 +1、上限到了就拒绝而不是写出界值。
 *
 * `fillMode` 写死 `solid`、同时带一份渐变参数：用户切到"渐变"那一刻画面不该跳色，
 * 所以渐变的 from/to 先与纯色同色，改颜色才看见渐变。
 */
export function planShapeElementAdd(input: NewShapeInput): AddShapePlan {
  if (input.elements.length >= LIMITS.elementsPerScene) {
    return {
      ok: false,
      reason: `本场景元素已到上限 ${String(LIMITS.elementsPerScene)}，先删一个再新建`,
    };
  }
  let maxZ = 0;
  for (const element of input.elements) {
    if (element.zIndex > maxZ) maxZ = element.zIndex;
  }
  const geometry = SHAPE_GEOMETRY[input.kind];
  return {
    ok: true,
    element: {
      id: input.elementId,
      name: SHAPE_LABELS[input.kind],
      type: "shape",
      shape: input.kind,
      transform: { ...geometry, rotation: 0 },
      fillMode: "solid",
      fill: SHAPE_FILL,
      gradient: { type: "linear", angle: 0, from: SHAPE_FILL, to: SHAPE_FILL },
      // schema 的 default 只在解析时补，这里写全：新建的元素不该靠"解析时被补"才对
      radius: 0,
      opacity: 1,
      hidden: false,
      zIndex: Math.min(10000, maxZ + 1),
      locked: false,
      timing: { start: 0, duration: Math.max(1, input.sceneDurationMs) },
    },
  };
}

export type LockPlan =
  | {
      readonly ok: true;
      readonly command: {
        readonly kind: "element.flags";
        readonly sceneId: string;
        readonly elementId: string;
        readonly locked: boolean;
      };
    }
  | { readonly ok: false; readonly reason: string };

/**
 * 锁定 / 解锁（`ELM-02`）。`element.flags` 从 T26 起就存在，但界面一直没有入口
 * ——而 `locked` 的语义被别处广泛依赖：对齐会跳过锁定元素、拖拽/缩放在交互层被拦、
 * 删除会拒绝。**一个改不出来的开关等于没有这个字段**，所以这里补上界面那一步。
 *
 * 两处拒绝：
 * 1. 找不到元素（文档刚变过、选中态已失效）；
 * 2. 目标状态与现值相同 —— 不产命令。`applyElementFlags` 对同值会返回 `{ok:true, doc}`
 *    且 doc 不变，但我们仍要在这里挡掉：否则撤销栈里会多一个"什么都没做"的步，
 *    用户按 Ctrl+Z 时以为撤销失败了。
 *
 * 注意 `hidden` 不在这里做：`Element` schema 没有该字段，`applyElementFlags` 会显式
 * 拒绝（VALIDATION）而不是静默忽略——要加隐藏得先动契约（见台账 backlog）。
 */
export function planElementLock(input: {
  readonly elements: readonly { readonly id: string; readonly locked: boolean }[];
  readonly sceneId: string;
  readonly elementId: string;
  readonly locked: boolean;
}): LockPlan {
  const target = input.elements.find((element) => element.id === input.elementId);
  if (target === undefined) return { ok: false, reason: "找不到要改标记的元素" };
  if (target.locked === input.locked) {
    return {
      ok: false,
      reason: input.locked ? "已经是「已锁定」，没有可提交的改动" : "已经是「未锁定」，没有可提交的改动",
    };
  }
  return {
    ok: true,
    command: { kind: "element.flags", sceneId: input.sceneId, elementId: input.elementId, locked: input.locked },
  };
}

/** 元素名上限：与 `Element.name` 的 schema 约束一致（max 120） */
export const ELEMENT_NAME_MAX = 120;

/** 复制时新元素的名字后缀。单独截断后缀、不砍源名，源名可能已贴着上限 */
const DUPLICATE_SUFFIX = " 副本";

const TYPE_LABELS: Record<Element["type"], string> = {
  text: "文字",
  image: "图片",
  video: "视频",
  shape: "形状",
};

/** 复制时相对源元素的错位量：完全重合会让用户以为"点了没反应" */
const DUPLICATE_OFFSET = 0.02;

export type DuplicateElementPlan =
  | { readonly ok: true; readonly element: Element }
  | { readonly ok: false; readonly reason: string };

/**
 * 复制元素（`ELM-03`）。命令层没有 `element.duplicate`，也不需要新增一条：
 * `element.add` 收的就是"一条完整合法元素"，复制 = 把源元素换个 `id` 再 `add` 一次。
 * 这样逆命令自动成立（`element.remove`），撤销栈一行不用改。
 *
 * 四处判断，各有理由：
 * 1. **找不到**：无效选中（文档刚变过）；
 * 2. **源已锁定**：复制品若继承 `locked`，用户点完「复制」得到一块动不了的块，只会
 *    以为按钮坏了；若把副本解锁，又违背"锁定的东西别动"的直觉 —— 所以拒绝并指路先解锁；
 * 3. **到上限**：`LIMITS.elementsPerScene`，复制会越界；
 * 4. **错位与夹取**：`x/y` 平移 0.02 但夹在 `[0, 1-宽/高]` 内，否则新块会露到画布外。
 *
 * `zIndex` 取场景最大值 +1（与「新建文本」同一条口径：新东西在最上面），
 * 但副本**不继承** `locked`（同 2 的反面），其余字段原样带走。
 */
export function planElementDuplicate(input: {
  readonly elements: readonly Element[];
  readonly elementId: string;
  readonly newElementId: string;
}): DuplicateElementPlan {
  const source = input.elements.find((element) => element.id === input.elementId);
  if (source === undefined) return { ok: false, reason: "找不到要复制的元素" };
  if (source.locked) return { ok: false, reason: "元素已锁定，先解锁再复制（复制品会立刻可拖动）" };
  if (input.elements.length >= LIMITS.elementsPerScene) {
    return {
      ok: false,
      reason: `本场景元素已到上限 ${String(LIMITS.elementsPerScene)}，先删一个再复制`,
    };
  }
  let maxZ = 0;
  for (const element of input.elements) {
    if (element.zIndex > maxZ) maxZ = element.zIndex;
  }
  const label = source.name ?? TYPE_LABELS[source.type];
  const base = label
    .slice(0, Math.max(1, ELEMENT_NAME_MAX - DUPLICATE_SUFFIX.length))
    .trimEnd();
  const { x, y, width, height } = source.transform;
  return {
    ok: true,
    element: {
      ...source,
      id: input.newElementId,
      name: `${base}${DUPLICATE_SUFFIX}`,
      transform: {
        ...source.transform,
        x: Math.min(x + DUPLICATE_OFFSET, Math.max(0, 1 - width)),
        y: Math.min(y + DUPLICATE_OFFSET, Math.max(0, 1 - height)),
      },
      zIndex: Math.min(10000, maxZ + 1),
    },
  };
}

/* ------------------------------------------------------------------ *
 * 多选批量（`ELM-04`）
 * ------------------------------------------------------------------ */

export type RemoveManyPlan =
  | { readonly ok: true; readonly commands: readonly ElementRemoveCommand[] }
  | { readonly ok: false; readonly reason: string };

/**
 * 多选批量删除（`ELM-04`）。此前右栏的「删除元素」只认最后一个选中元素：
 * 框选三块按删除，只掉一块，另外两块还在——这是**最容易被当成"按钮坏了"**的一类。
 *
 * 一处关键取舍：**有任何一个锁定就整批拒绝**，而不是"跳过锁定的删其余"。
 * 理由是失败要看得见：跳过意味着用户看到"某个块还在"，却不知道是锁定导致的，
 * 也不知道自己该去解锁哪一个。拒绝时点名是哪几个，用户一步就能改对。
 */
export function planElementRemoveMany(input: {
  readonly sceneId: string;
  readonly elements: readonly Element[];
  readonly elementIds: readonly string[];
}): RemoveManyPlan {
  const ids = input.elementIds;
  if (ids.length === 0) return { ok: false, reason: "先选至少一个元素" };
  const missing = ids.filter((id) => !input.elements.some((element) => element.id === id));
  if (missing.length > 0) {
    return { ok: false, reason: `选中的元素已不在本场景：${missing.join("、")}` };
  }
  const locked = ids.filter((id) => input.elements.find((element) => element.id === id)?.locked === true);
  if (locked.length > 0) {
    return {
      ok: false,
      reason: `有 ${String(locked.length)} 个元素已锁定，先解锁再删：${locked.join("、")}`,
    };
  }
  return {
    ok: true,
    commands: ids.map((elementId) => ({ kind: "element.remove" as const, sceneId: input.sceneId, elementId })),
  };
}

export type DuplicateManyPlan =
  | { readonly ok: true; readonly elements: readonly Element[] }
  | { readonly ok: false; readonly reason: string };

/**
 * 多选批量复制。每份副本的错位量按序号累加（0.02、0.04…），否则整批副本会叠成一张，
 * 用户只会看到"好像只复制了一份"。`id` 由宿主注入发号器（纯函数不认识场景）。
 */
export function planElementDuplicateMany(input: {
  readonly elements: readonly Element[];
  readonly elementIds: readonly string[];
  readonly nextId: (source: Element, index: number) => string;
}): DuplicateManyPlan {
  const ids = input.elementIds;
  if (ids.length === 0) return { ok: false, reason: "先选至少一个元素" };
  const sources = ids.map((id) => input.elements.find((element) => element.id === id));
  const missing = ids.filter((id, index) => sources[index] === undefined);
  if (missing.length > 0) {
    return { ok: false, reason: `选中的元素已不在本场景：${missing.join("、")}` };
  }
  const locked = sources.filter((source) => source?.locked === true);
  if (locked.length > 0) {
    return { ok: false, reason: `有 ${String(locked.length)} 个元素已锁定，先解锁再复制` };
  }
  if (input.elements.length + ids.length > LIMITS.elementsPerScene) {
    return {
      ok: false,
      reason: `复制后会超过本场景上限 ${String(LIMITS.elementsPerScene)}，先删几个再复制`,
    };
  }
  let maxZ = 0;
  for (const element of input.elements) {
    if (element.zIndex > maxZ) maxZ = element.zIndex;
  }
  const copies: Element[] = [];
  for (const [index, source] of sources.entries()) {
    if (source === undefined) continue;
    const { x, y, width, height } = source.transform;
    const step = DUPLICATE_OFFSET * (index + 1);
    const label = source.name ?? TYPE_LABELS[source.type];
    const base = label
      .slice(0, Math.max(1, ELEMENT_NAME_MAX - DUPLICATE_SUFFIX.length))
      .trimEnd();
    copies.push({
      ...source,
      id: input.nextId(source, index),
      name: `${base}${DUPLICATE_SUFFIX}`,
      transform: {
        ...source.transform,
        x: Math.min(x + step, Math.max(0, 1 - width)),
        y: Math.min(y + step, Math.max(0, 1 - height)),
      },
      zIndex: Math.min(10000, maxZ + 1 + index),
    });
  }
  return { ok: true, elements: copies };
}
