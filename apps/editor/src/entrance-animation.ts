/**
 * 入场 / 退场动画预设（PRD A-01 + A-02）。
 *
 * 一句话：预设不是文档里的一种新东西，它只是"往场景的 `animations` 里写几条普通关键帧"的
 * 一个小工具。落地后移动关键帧、改缓动、删轨，用的还是 T27 那套 `keyframe.*` / `animation.*`
 * 命令——**关键帧始终是时间的唯一函数**，没有任何"预设"运行期概念需要引擎认识。
 *
 * 预设全部落在 7 个"覆盖量"属性上：opacity / x / y / scale / rotation / wipe / reveal。
 * width / height 不碰——缩放靠 `scale` 乘，改 width 会把元素比例与命中框一起改掉。
 *
 * ## 这一层最要紧的一件事：入场与退场共用同一条轨
 *
 * `scene.animations` 里一个 (元素, 属性) 只能有一条轨（`animation.add` 撞已有轨报
 * VALIDATION）。所以"元素淡入 + 淡出"不能是两条 opacity 轨，必须是**一条四帧轨**：
 * `(0, 0) → (d, 1) → (D−d, 1) → (D, 0)`。
 *
 * 于是应用预设时不是"删轨重写"，而是**只改这一端**：
 * - 入场预设 merge 轨的**头部**：写 `(0, 从) → (d, 到)`，保留所有 `t > d` 的帧（退场那一段）；
 * - 退场预设 merge 轨的**尾部**：写 `(D−d, 起) → (D, 终)`，保留所有 `t < D−d` 的帧（入场那一段）。
 *
 * 这也是"预设没有运行期身份"的必然结果：它认不出哪帧是自己写的，只能按位置分工。
 * 副作用写在文档与按钮 title 里：**同一端的手工关键帧会被这一端接管**，另一端不受影响。
 */
import type { AnimationAddCommand, AnimationRemoveCommand } from "@repo/editor-core";
import type { AnimatableProperty, AnimationTrack, Element } from "@repo/schema";

/** schema 只导出了 `Keyframe` 这个 zod 对象、没导类型，从轨上取元素类型最省事。 */
type Keyframe = AnimationTrack["keyframes"][number];

/** 一条预设要写的轨：一个属性 + 至少两帧。与 `animation.add` 的入参一一对应。 */
export interface PlannedTrack {
  readonly property: AnimatableProperty;
  readonly keyframes: readonly Keyframe[];
}

export type EntrancePresetId =
  | "fade"
  | "slide-up"
  | "slide-down"
  | "slide-left"
  | "slide-right"
  | "zoom-in"
  | "zoom-out"
  | "spin"
  | "wipe"
  | "typewriter";

export type ExitPresetId =
  | "fade-out"
  | "slide-up-out"
  | "slide-down-out"
  | "slide-left-out"
  | "slide-right-out"
  | "zoom-in-out"
  | "zoom-out-out"
  | "spin-out"
  | "wipe-out"
  | "typewriter-out";

export interface PresetMeta<Id extends string> {
  readonly id: Id;
  /** 右栏按钮上的字 */
  readonly label: string;
  /** 悬停说明：写清"从哪来、到哪去" */
  readonly hint: string;
}

/** 入场按钮顺序：先最常见的淡入，再位移，再缩放，再旋转，最后两个要渲染器配合的。 */
export const ENTRANCE_PRESETS: readonly PresetMeta<EntrancePresetId>[] = [
  { id: "fade", label: "淡入", hint: "透明度 0 → 1，位置不动" },
  { id: "slide-up", label: "上滑", hint: "从下方自身高度 1.2 倍处升到原位" },
  { id: "slide-down", label: "下滑", hint: "从上方自身高度 1.2 倍处落到原位" },
  { id: "slide-left", label: "左滑", hint: "从右侧自身宽度 1.2 倍处横向进来" },
  { id: "slide-right", label: "右滑", hint: "从左侧自身宽度 1.2 倍处横向进来" },
  { id: "zoom-in", label: "放大", hint: "从 0.6 倍绕中心放大到原尺寸" },
  { id: "zoom-out", label: "缩小", hint: "从 1.4 倍绕中心收回到原尺寸" },
  { id: "spin", label: "旋转", hint: "逆时针 90° 转回正向" },
  { id: "wipe", label: "擦除", hint: "从左往右揭开，像有人拿着板擦往后擦" },
  { id: "typewriter", label: "打字机", hint: "一个字一个字打出来（只对文字元素）" },
];

/** 退场按钮顺序与入场一一对应，方便左右扫一眼就知道哪两个是同一族。 */
export const EXIT_PRESETS: readonly PresetMeta<ExitPresetId>[] = [
  { id: "fade-out", label: "淡出", hint: "透明度 1 → 0，位置不动" },
  { id: "slide-up-out", label: "上滑出", hint: "向上方自身高度 1.2 倍处离场" },
  { id: "slide-down-out", label: "下滑出", hint: "向下方自身高度 1.2 倍处离场" },
  { id: "slide-left-out", label: "左滑出", hint: "向左侧自身宽度 1.2 倍处离场" },
  { id: "slide-right-out", label: "右滑出", hint: "向右侧自身宽度 1.2 倍处离场" },
  { id: "zoom-in-out", label: "放大出", hint: "一边放大到 1.6 倍一边退出" },
  { id: "zoom-out-out", label: "缩小出", hint: "一边缩小到 0.4 倍一边消失" },
  { id: "spin-out", label: "旋转出", hint: "顺时针再转 90° 转走" },
  { id: "wipe-out", label: "擦除出", hint: "从左往右擦掉，进度倒着走" },
  { id: "typewriter-out", label: "打字机出", hint: "一个字一个字收回去（只对文字元素）" },
];

export type EmphasisPresetId = "pulse" | "shake" | "blink" | "float";

/**
 * 强调动画预设（`A-03`）：元素**在场期间反复**做的动作。
 *
 * 与入场/退场最根本的区别：这两个是"从 A 到 B 走一次"，可以写成关键帧；强调是"一直在动"，
 * 没有终点，只能写成元素上的一个声明（`Element.emphasis`），由引擎按周期调制
 * （`packages/engine/src/resolve.ts` 的 `applyEmphasis`）。
 *
 * 所以这里只有文案与按钮顺序，**没有 `plan*Commands`**——点这个按钮发的是
 * `element.emphasis` 一条命令，不是一组关键帧。
 */
export const EMPHASIS_PRESETS: readonly PresetMeta<EmphasisPresetId>[] = [
  { id: "pulse", label: "脉冲", hint: "缩放 1 → 1.08 → 1，0.7 秒一个周期" },
  { id: "shake", label: "抖动", hint: "左右晃动自身宽度的 4%，0.32 秒一个周期" },
  { id: "blink", label: "闪烁", hint: "透明度在 100% 与 25% 之间呼吸，0.9 秒一个周期" },
  { id: "float", label: "漂浮", hint: "上下浮动自身高度的 5%，1.6 秒一个周期" },
];

export const ENTRANCE_DEFAULT_MS = 600;/** 再短就看不出动作了，所以给个地板；上限是被元素自己的时长卡住。 */
export const ENTRANCE_MIN_MS = 120;
/** 位移倍数：1.2 个自身尺寸，出场时正好完全在框外，不会只剩一条边露在画面里。 */
const SLIDE_FACTOR = 1.2;
/** 入场缓动统一 easeOut：要么冲进来就停住，要么别做，easeIn 起手太肉。 */
const ENTRANCE_EASING: Keyframe["easing"] = "easeOut";
/** 退场反过来用 easeIn：先慢慢松开、最后一下甩出去，收尾才干脆。 */
const EXIT_EASING: Keyframe["easing"] = "easeIn";

/**
 * 预设"接管"的属性集合。
 *
 * 只有这 7 个。入场只改这一端、退场只改那一端，另一端原样保留（见文件头）。
 * 代价：这 7 个属性上**对应那一端**的手工关键帧会被接管——预设认不出哪帧是自己写的。
 */
export const ENTRANCE_OWNED_PROPERTIES: readonly AnimatableProperty[] = [
  "opacity",
  "x",
  "y",
  "scale",
  "rotation",
  "wipe",
  "reveal",
];

/**
 * 动作时长：默认 600ms，但不超过元素自己的在场时长——关键帧 `t` 是相对元素起点的
 * 毫秒偏移，超出元素时长的那段永远播放不到，会变成"动画没演完元素就没了"。
 * 下限 120ms；元素时长比 120ms 还短时以元素时长为准。
 */
export function entranceDuration(element: Element, durationMs = ENTRANCE_DEFAULT_MS): number {
  const cap = element.timing.duration;
  return Math.max(Math.min(durationMs, cap), Math.min(ENTRANCE_MIN_MS, cap));
}

function segment(
  property: AnimatableProperty,
  from: number,
  to: number,
  startT: number,
  endT: number,
  easing: Keyframe["easing"],
): PlannedTrack {
  return {
    property,
    keyframes: [
      { t: startT, value: from, easing },
      { t: endT, value: to, easing },
    ],
  };
}

/**
 * 把入场预设展开成**头部**轨（t 从 0 到 d）。纯函数，用例里断言具体数字。
 *
 * 位移以元素当前值为终点（`element.transform.x` 等），不是 0：元素放在哪就从哪收尾，
 * 预设不会把元素搬走。
 */
export function planEntrance(
  preset: EntrancePresetId,
  element: Element,
  durationMs: number = ENTRANCE_DEFAULT_MS,
): readonly PlannedTrack[] {
  const d = entranceDuration(element, durationMs);
  const { x, y, width, height, rotation } = element.transform;
  const head = (property: AnimatableProperty, from: number, to: number): PlannedTrack =>
    segment(property, from, to, 0, d, ENTRANCE_EASING);

  switch (preset) {
    case "fade":
      return [head("opacity", 0, element.opacity)];
    case "slide-up":
      return [head("y", y + height * SLIDE_FACTOR, y)];
    case "slide-down":
      return [head("y", y - height * SLIDE_FACTOR, y)];
    // 「左滑」= 往左进来，所以起点在右边
    case "slide-left":
      return [head("x", x + width * SLIDE_FACTOR, x)];
    case "slide-right":
      return [head("x", x - width * SLIDE_FACTOR, x)];
    case "zoom-in":
      return [head("scale", 0.6, 1)];
    case "zoom-out":
      return [head("scale", 1.4, 1)];
    case "spin":
      return [head("rotation", rotation - 90, rotation)];
    case "wipe":
      // 0 → 1 的进度，具体翻成什么样式归渲染器（clip-path inset）
      return [head("wipe", 0, 1)];
    case "typewriter":
      // 非文字元素没有"字"可打：返回空轨，UI 也不给它这个按钮（双保险，防外部调用）
      return element.type === "text" ? [head("reveal", 0, 1)] : [];
  }
}

/**
 * 把退场预设展开成**尾部**轨（t 从 D−d 到 D，D = 元素在场时长）。
 *
 * 终点时刻 D 恰好是元素消失的那一刻（`visible` 要求 t < start+duration），
 * 所以"演完"与"消失"是同一下，不会出现元素已经不见了动画还在跑的观感。
 */
export function planExit(
  preset: ExitPresetId,
  element: Element,
  durationMs: number = ENTRANCE_DEFAULT_MS,
): readonly PlannedTrack[] {
  const d = entranceDuration(element, durationMs);
  const end = element.timing.duration;
  const start = Math.max(0, end - d);
  const { x, y, width, height, rotation } = element.transform;
  const tail = (property: AnimatableProperty, from: number, to: number): PlannedTrack =>
    segment(property, from, to, start, end, EXIT_EASING);

  switch (preset) {
    case "fade-out":
      return [tail("opacity", element.opacity, 0)];
    case "slide-up-out":
      return [tail("y", y, y - height * SLIDE_FACTOR)];
    case "slide-down-out":
      return [tail("y", y, y + height * SLIDE_FACTOR)];
    case "slide-left-out":
      return [tail("x", x, x - width * SLIDE_FACTOR)];
    case "slide-right-out":
      return [tail("x", x, x + width * SLIDE_FACTOR)];
    case "zoom-in-out":
      return [tail("scale", 1, 1.6)];
    case "zoom-out-out":
      return [tail("scale", 1, 0.4)];
    case "spin-out":
      return [tail("rotation", rotation, rotation + 90)];
    case "wipe-out":
      return [tail("wipe", 1, 0)];
    case "typewriter-out":
      return element.type === "text" ? [tail("reveal", 1, 0)] : [];
  }
}

/** 计划器只关心场景 id 与动画轨，不整份 Doc 传进来（纯函数好测）。 */
export interface EntranceScene {
  readonly id: string;
  readonly animations: readonly AnimationTrack[];
}

export type EntranceCommand = AnimationAddCommand | AnimationRemoveCommand;

/** 一条轨在某个元素上的帧；没有轨返回 null（"存在"与"空轨"要分清，命令不同） */
function framesOf(
  scene: EntranceScene,
  elementId: string,
  property: AnimatableProperty,
): readonly Keyframe[] | null {
  const track = scene.animations.find((item) => item.targetId === elementId && item.property === property);
  return track?.keyframes ?? null;
}

function sameFrames(a: readonly Keyframe[], b: readonly Keyframe[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((frame, index) => {
    const other = b[index];
    return (
      other !== undefined && frame.t === other.t && frame.value === other.value && frame.easing === other.easing
    );
  });
}

/**
 * 把"这一端要写的分段"合进已有轨，并翻译成命令。
 *
 * 为什么不能简单地"删轨重写"：入场与退场共用同一条轨（见文件头）。删掉整条 opacity 轨
 * 会把退场那一端一起抹掉，用户会发现"设过淡出，再点一次淡入，淡出没了"。
 * 所以按位置分工：`head` 只重写 `[0, d]`，保留 `t > d` 的帧；`tail` 只重写
 * `[D−d, D]`，保留 `t < D−d` 的帧。
 *
 * 另一端被挤到不足 2 帧（schema 要求 min 2）时这条轨就没有意义了，直接删。
 */
function planSide(
  side: "head" | "tail",
  element: Element,
  scene: EntranceScene,
  segments: readonly PlannedTrack[],
  windowEdge: number,
): readonly EntranceCommand[] {
  const written = new Map(segments.map((item) => [item.property, item]));
  const commands: EntranceCommand[] = [];

  for (const property of ENTRANCE_OWNED_PROPERTIES) {
    const existing = framesOf(scene, element.id, property);
    const seg = written.get(property);

    let desired: Keyframe[] | null;
    if (seg !== undefined) {
      const segFrames = seg.keyframes;
      const segStart = segFrames[0]?.t ?? 0;
      const segEnd = segFrames[segFrames.length - 1]?.t ?? 0;
      const keep = (existing ?? []).filter((frame) =>
        side === "head" ? frame.t > segEnd : frame.t < segStart,
      );
      desired = side === "head" ? [...segFrames, ...keep] : [...keep, ...segFrames];
    } else if (existing !== null) {
      // 这一端没写这个属性：把它在这一端上的帧摘掉，另一端原样留下
      const keep = existing.filter((frame) => (side === "head" ? frame.t > windowEdge : frame.t < windowEdge));
      desired = keep.length >= 2 ? keep : null;
    } else {
      desired = null;
    }

    if (desired === null) {
      if (existing !== null) {
        commands.push({ kind: "animation.remove", sceneId: scene.id, elementId: element.id, property });
      }
      continue;
    }
    if (existing !== null && sameFrames(existing, desired)) continue;
    if (existing !== null) {
      commands.push({ kind: "animation.remove", sceneId: scene.id, elementId: element.id, property });
    }
    commands.push({
      kind: "animation.add",
      sceneId: scene.id,
      elementId: element.id,
      property,
      keyframes: desired,
    });
  }

  return commands;
}

/**
 * 入场落库命令：写轨的头部，保留尾部。
 *
 * `animation.add` 撞已有轨报 VALIDATION、`animation.remove` 打空报 NOT_FOUND，而
 * `applyDocCommands` **整批失败即整体不提交**——所以命令全按"当前文档里真有什么"挑。
 * 整批一次提交 = 一步历史：撤销一次回到点之前。
 */
export function planEntranceCommands(
  preset: EntrancePresetId,
  element: Element,
  scene: EntranceScene,
): readonly EntranceCommand[] {
  return planSide("head", element, scene, planEntrance(preset, element), entranceDuration(element));
}

/** 退场落库命令：写轨的尾部，保留头部。 */
export function planExitCommands(
  preset: ExitPresetId,
  element: Element,
  scene: EntranceScene,
): readonly EntranceCommand[] {
  const tailStart = Math.max(0, element.timing.duration - entranceDuration(element));
  return planSide("tail", element, scene, planExit(preset, element), tailStart);
}

/**
 * 「清除动画」：删这个元素**现存全部**动画轨（入场与退场一起）。
 *
 * 为什么一刀全删而不是只删预设写过的那条：元素也可能有手加的关键帧（T27 的关键帧面板），
 * 用户按清除时想的是"别让它动了"，逐条猜哪条是预设来的只会让人困惑。
 */
export function planClearEntranceCommands(
  element: Element,
  scene: EntranceScene,
): readonly EntranceCommand[] {
  return scene.animations
    .filter((track) => track.targetId === element.id)
    .map((track) => ({
      kind: "animation.remove" as const,
      sceneId: scene.id,
      elementId: element.id,
      property: track.property,
    }));
}
