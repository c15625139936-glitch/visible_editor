/**
 * 入场动画预设（T53 / PRD A-01 的数值类 8 个）。
 *
 * 一句话：预设不是文档里的一种新东西，它只是"往场景的 `animations` 里写几条普通关键帧轨"的
 * 一个小工具。落地后移动关键帧、改缓动、删轨，用的还是 T27 那套 `keyframe.*` / `animation.*`
 * 命令——**关键帧始终是时间的唯一函数**，没有任何"预设"运行期概念需要引擎认识。
 *
 * 为什么只需要 8 个、且都在数值属性上：
 *   A-01 的九个预设里，只有「擦除」（clip-path 裁切）与「打字机」（按字符裁切）动的是渲染结构，
 *   其余九个都能展开成 x / y / opacity / scale / rotation 的关键帧。这一刀先做数值类，
 *   擦除与打字机另起一刀改渲染器，免得一个 commit 同时动"数据侧"和"绘制侧"。
 *
 * 偏移量全部用**元素自身尺寸**当单位（滑入距离 = 自身宽/高 × 1.2），不写死像素：
 * 同一个预设套到标题和套到背景板，观感才一致。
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

export interface EntrancePreset {
  readonly id: EntrancePresetId;
  /** 右栏按钮上的字 */
  readonly label: string;
  /** 悬停说明：写清"从哪来、到哪去" */
  readonly hint: string;
}

/** 右栏按钮的顺序：先最常见的淡入，再位移，再缩放，最后旋转。 */
export const ENTRANCE_PRESETS: readonly EntrancePreset[] = [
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

export const ENTRANCE_DEFAULT_MS = 600;
/** 再短就看不出动作了，所以给个地板；上限是被元素自己的时长卡住。 */
export const ENTRANCE_MIN_MS = 120;
/** 位移倍数：1.2 个自身尺寸，出场时正好完全在框外，不会只剩一条边露在画面里。 */
const SLIDE_FACTOR = 1.2;
/** 缓动统一 easeOut：入场要么"冲进来就停住"要么别做，easeIn 起手太肉。 */
const ENTRANCE_EASING: Keyframe["easing"] = "easeOut";

/**
 * 入场时长：默认 600ms，但不能超过元素自己的在场时长——
 * 关键帧 `t` 是相对元素起点的毫秒偏移，超出元素时长的那段永远播放不到，
 * 会变成"动画没演完元素就没了"。下限 120ms；元素时长比 120ms 还短时以元素时长为准
 * （那种情况下元素本来就一闪而过，动画长短已无意义）。
 */
export function entranceDuration(element: Element, durationMs = ENTRANCE_DEFAULT_MS): number {
  const cap = element.timing.duration;
  return Math.max(Math.min(durationMs, cap), Math.min(ENTRANCE_MIN_MS, cap));
}

function track(
  property: AnimatableProperty,
  from: number,
  to: number,
  durationMs: number,
): PlannedTrack {
  return {
    property,
    keyframes: [
      { t: 0, value: from, easing: ENTRANCE_EASING },
      { t: durationMs, value: to, easing: ENTRANCE_EASING },
    ],
  };
}

/**
 * 把预设展开成轨。纯函数：同样的 (preset, element, duration) 一定得到同样的轨，
 * 所以能在 jsdom 用例里断言具体数字，也能在 UI 侧先算好再一次性提交。
 *
 * 位移以**元素当前值**为终点（`element.transform.x` 等），不是 0：
 * 元素放在哪就从哪收尾，预设不会把元素搬走。
 */
export function planEntrance(
  preset: EntrancePresetId,
  element: Element,
  durationMs: number = ENTRANCE_DEFAULT_MS,
): readonly PlannedTrack[] {
  const d = entranceDuration(element, durationMs);
  const { x, y, width, height, rotation } = element.transform;

  switch (preset) {
    case "fade":
      return [track("opacity", 0, element.opacity, d)];
    case "slide-up":
      return [track("y", y + height * SLIDE_FACTOR, y, d)];
    case "slide-down":
      return [track("y", y - height * SLIDE_FACTOR, y, d)];
    case "slide-left":
      // 「左滑」= 往左进来，所以起点在右边
      return [track("x", x + width * SLIDE_FACTOR, x, d)];
    case "slide-right":
      return [track("x", x - width * SLIDE_FACTOR, x, d)];
    case "zoom-in":
      return [track("scale", 0.6, 1, d)];
    case "zoom-out":
      return [track("scale", 1.4, 1, d)];
    case "spin":
      return [track("rotation", rotation - 90, rotation, d)];
    case "wipe":
      // 0 → 1 的进度，具体翻成什么样式归渲染器（clip-path inset）
      return [track("wipe", 0, 1, d)];
    case "typewriter":
      // 非文字元素没有"字"可打：返回空轨，UI 也不给它这个按钮（双保险，防外部调用）
      return element.type === "text" ? [track("reveal", 0, 1, d)] : [];
  }
}

/**
 * 预设"接管"的属性集合。
 *
 * 入场预设只碰这 5 个：opacity / x / y / scale / rotation。width / height 不碰——
 * 缩放是靠 `scale` 乘出来的，改 width 会把元素的比例与命中框一起改掉，不是入场的语义。
 *
 * 换预设时会**清掉这 5 个属性上的既有轨**，不只是新预设自己要写的那一个。
 * 理由：用户点「放大」时脑子里是"换一种出场方式"，如果上一刀的淡入轨还留着，
 * 元素会一边淡入一边放大——那不是换预设，是叠加。代价是这 5 个属性上手加的关键帧
 * 也会一起被接管（按钮 title 与文档里都写明），这是"预设＝一组普通关键帧"的必然结果：
 * 预设没有自己的运行期身份，认不出哪条轨是自己写的。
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

export type EntranceCommand = AnimationAddCommand | AnimationRemoveCommand;

/**
 * 落库命令：先清接管属性上的旧轨，再写新轨。
 *
 * `animation.add` 遇到已有轨会报 VALIDATION（T27 起就是这规矩，故意不静默覆盖），
 * `animation.remove` 打到不存在的轨会报 NOT_FOUND，而 `applyDocCommands` 是
 * **整批失败即整体不提交**——所以两条都得按"当前文档里真有什么"来挑命令。
 *
 * 整批一起提交 = 一步历史：撤销一次就回到换预设之前，而不是删一次加一次按两下。
 */
export function planEntranceCommands(
  preset: EntrancePresetId,
  element: Element,
  scene: EntranceScene,
): readonly EntranceCommand[] {
  const tracks = planEntrance(preset, element);
  const written = new Set<AnimatableProperty>(tracks.map((track) => track.property));
  const commands: EntranceCommand[] = [];

  for (const property of ENTRANCE_OWNED_PROPERTIES) {
    if (written.has(property)) continue; // 下面 add 之前会先删它自己
    if (hasTrack(scene, element.id, property)) {
      commands.push({ kind: "animation.remove", sceneId: scene.id, elementId: element.id, property });
    }
  }

  for (const { property, keyframes } of tracks) {
    if (hasTrack(scene, element.id, property)) {
      commands.push({ kind: "animation.remove", sceneId: scene.id, elementId: element.id, property });
    }
    commands.push({ kind: "animation.add", sceneId: scene.id, elementId: element.id, property, keyframes });
  }

  return commands;
}

/** 计划器只关心场景 id 与动画轨，不整份 Doc 传进来（纯函数好测）。 */
export interface EntranceScene {
  readonly id: string;
  readonly animations: readonly AnimationTrack[];
}

function hasTrack(scene: EntranceScene, elementId: string, property: AnimatableProperty): boolean {
  return scene.animations.some((track) => track.targetId === elementId && track.property === property);
}

/**
 * 「清除入场动画」：删这个元素**现存全部**动画轨。
 *
 * 为什么一刀全删而不是只删预设写过的那条：元素也可能有手加的关键帧（T27 的关键帧面板），
 * 用户按"清除入场动画"时想的是"别让它在入场时动"，逐条猜哪条是预设来的只会让人困惑。
 * 按钮文案与 title 里都写清"清掉这个元素的全部动画轨"。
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
