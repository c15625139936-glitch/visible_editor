/**
 * editor-core 命令表（T03 / CHG-031）：**只冻结形状，不写执行**。
 *
 * 28 条文档命令（作品 1 / 场景 8 / 音频条 5 / 元素 7 / 动画轨 2 / 关键帧 5）的类型、`COMMAND_KINDS`
 * 表、`CommandResult` 与 `ApplyCommand` / `InvertCommand` 类型别名。
 * `applyCommand` / `invertCommand` 的实现归 T26（时间轴）与 T27（关键帧）。
 *
 * 八条裁定落到类型上：
 * - D1 纯数据：每个命令都是 `readonly` 字段的对象，**无函数字段、无闭包**，可 JSON 往返。
 * - D2/D3 逆由推导：逆不写在命令里（无 `undo()`），由 `InvertCommand` 从
 *   `(docBefore, cmd)` 算出，返回**命令或命令序列或 null**（`scene.split` → 序列）。
 * - D4 复合原子：`scene.add` 直接携带完整 `Scene`；`scene.remove` 的逆带整场景快照。
 * - D5 零 id 生成：`newSceneId` / `element` 等一律由调用方提供，本包不产 id。
 * - D6 单位：时间整数毫秒（`...Ms`）；`element.transform` 四值全 0–1 相对。
 * - D7 无会话态：命令不含 selection / playhead / 视图缩放。
 * - D8 校验前置：`ApplyCommand` 返回 `CommandResult`，失败 `ok:false`，不抛。
 */
import type { AnimatableProperty, AudioCue, Doc, Element, Scene, SceneGroup, TextElement } from "@repo/schema";

/** schema 的关键帧类型。不直接写 `Keyframe`——lib.dom 有同名全局接口（T26-c1 首跑撞上） */
type SchemaKeyframe = Scene["animations"][number]["keyframes"][number];

/** 元素包围盒，四值全 0–1 相对（CHG-013 / D6）。 */
export type Transform = {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
};

/**
 * 31 个命令 kind（E-03 加 `text.runs`，E-08 加 `group.set`，T-06 加 `scene.durationMode`，
 * A-03 加 `element.emphasis`），一律 `<域>.<动作>`（§4，逐字）。
 */
export type CommandKind =
  | "canvas.set"
  | "audio.add" | "audio.move" | "audio.patch" | "audio.remove" | "audio.trim"
  | "scene.add" | "scene.remove" | "scene.move" | "scene.split"
  | "scene.trim" | "scene.rename" | "scene.duplicate" | "scene.transition"
  | "scene.durationMode"
  | "element.add" | "element.remove" | "element.reorder"
  | "element.transform" | "element.patch" | "element.flags" | "text.runs"
  | "element.emphasis"
  | "group.set"
  | "keyframe.add" | "keyframe.remove" | "keyframe.move" | "keyframe.setValue"
  | "keyframe.setEasing"
  | "animation.add" | "animation.remove";

/** 运行时的 kind 清单；`satisfies` 保证每一项都是合法 `CommandKind`。 */
export const COMMAND_KINDS = [
  "canvas.set",
  "audio.add", "audio.move", "audio.patch", "audio.remove", "audio.trim",
  "scene.add", "scene.remove", "scene.move", "scene.split",
  "scene.trim", "scene.rename", "scene.duplicate", "scene.transition", "scene.durationMode",
  "element.add", "element.remove", "element.reorder",
  "element.transform", "element.patch", "element.flags", "text.runs", "element.emphasis",
  "group.set",
  "keyframe.add", "keyframe.remove", "keyframe.move", "keyframe.setValue",
  "keyframe.setEasing",
  "animation.add", "animation.remove",
] as const satisfies readonly CommandKind[];

// 编译期双向锁死 `COMMAND_KINDS` 与 `CommandKind` 完全一致：
// 数组漏列 / 多列任一 kind，这里都取值为 false，`_Assert` 约束即报错——
// 让"19"有编译期保障，而不是靠数 grep（§5）。
type _KindsInArray = (typeof COMMAND_KINDS)[number];
type _Assert<T extends true> = T;
export type _COMMAND_KINDS_ARE_EXHAUSTIVE = _Assert<
  [_KindsInArray] extends [CommandKind]
    ? [CommandKind] extends [_KindsInArray]
      ? true
      : false
    : false
>;

/* ------------------------------------------------------------------ *
 * 作品（1）
 * ------------------------------------------------------------------ */

/** 改画布尺寸。`width` / `height` 应为整数 ≥ 1（校验在 T26 的 `applyCommand`）。 */
export type CanvasSetCommand = {
  readonly kind: "canvas.set";
  readonly width: number;
  readonly height: number;
};

/* ------------------------------------------------------------------ *
 * 场景（7）
 * ------------------------------------------------------------------ */

/** 插入完整场景（D4：不许"先建空再 patch"）。逆：`scene.remove{ sceneId }`。 */
export type SceneAddCommand = {
  readonly kind: "scene.add";
  readonly index: number;
  readonly scene: Scene;
};

/** 删除场景。逆：`scene.add{ index, scene: 快照 }`（快照含全部元素，D4）。 */
export type SceneRemoveCommand = {
  readonly kind: "scene.remove";
  readonly sceneId: string;
};

/** 移动场景顺序。逆：`scene.move{ sceneId, toIndex: fromIndex }`。 */
export type SceneMoveCommand = {
  readonly kind: "scene.move";
  readonly sceneId: string;
  readonly toIndex: number;
};

/**
 * 拆分场景。切点 `atLocalMs` 是**场景内局部时间**（D6）。
 * 逆：**命令序列**（D3）——`[scene.remove{新}, scene.remove{原}, scene.add{原 index, 原快照}]`。
 */
export type SceneSplitCommand = {
  readonly kind: "scene.split";
  readonly sceneId: string;
  readonly newSceneId: string;
  readonly atLocalMs: number;
};

/** 改场景时长。缩短时超出时长的关键帧保留、不静默删除（数据保护①）。逆：原 `durationMs`。 */
export type SceneTrimCommand = {
  readonly kind: "scene.trim";
  readonly sceneId: string;
  readonly durationMs: number;
};

/** 改场景名。逆：原 `name`。 */
export type SceneRenameCommand = {
  readonly kind: "scene.rename";
  readonly sceneId: string;
  readonly name: string;
};

/** 复制场景。`newSceneId` 由调用方提供（D5）。逆：`scene.remove{ newSceneId }`。 */
export type SceneDuplicateCommand = {
  readonly kind: "scene.duplicate";
  readonly sceneId: string;
  readonly newSceneId: string;
};

/**
 * 改场景转场（A-05）。`transition: null` = 清除（无转场）。
 *
 * 为什么用"整对象写"而不是 patch 字段：转场只有两个字段，且 kind 与 duration 必须
 * 同时成立（`durationMs` 还受场景时长约束）。分开写会出现"改了 kind、旧的 duration
 * 超了新场景时长"这种半合法中间态，而 `acceptScene` 每次都要跑完整校验，中间态会让
 * 一次 UI 操作变成两条命令、两步历史。
 *
 * 第一幕写转场不报错（会被运行时忽略）：把场景拖到最前是常规操作，为此拦一道
 * 校验只会碍事——这也是 `scene.move` 不会去清别人 transition 的原因。
 */
export type SceneTransitionCommand = {
  readonly kind: "scene.transition";
  readonly sceneId: string;
  /** `null` = 清除。这里不用 `Scene["transition"]`：那是 `| undefined`（可选键），
   *  而"清除"与"没写"在这条命令里是同一件事，用 undefined 会让调用方以为可以不传 */
  readonly transition: NonNullable<Scene["transition"]> | null;
};

/* ------------------------------------------------------------------ *
 * 音频条（5，TML-10）
 * ------------------------------------------------------------------ */

/**
 * 新增音频条。`cue` 整条带入（D4：不许"先建空再补齐"），id 由调用方提供（D5）——
 * 发号走 `uniqueAudioCueId(scene)`，和元素 / 场景同一条规则。
 * 逆：`audio.remove{ cueId }`。
 */
export type AudioAddCommand = {
  readonly kind: "audio.add";
  readonly sceneId: string;
  readonly cue: AudioCue;
  readonly index?: number;
};

/** 删除音频条。逆：`audio.add{ index, cue: 快照 }`（D4，口径同 `element.remove`）。 */
export type AudioRemoveCommand = {
  readonly kind: "audio.remove";
  readonly sceneId: string;
  readonly cueId: string;
};

/**
 * 沿时间轴移动音频条起点（`start` 是场景内局部时间，D6）。
 * 非循环音频移动后仍须满足 `start + duration ≤ scene.duration`（与 schema 同口径）。
 * 逆：原 `startMs`。
 */
export type AudioMoveCommand = {
  readonly kind: "audio.move";
  readonly sceneId: string;
  readonly cueId: string;
  readonly startMs: number;
};

/**
 * 裁音频条时长（只改 `duration`，不动 `start`——起点越界走 `audio.move`）。
 * 非循环音频裁后仍须满足 `start + durationMs ≤ scene.duration`。
 * 逆：原 `durationMs`。
 */
export type AudioTrimCommand = {
  readonly kind: "audio.trim";
  readonly sceneId: string;
  readonly cueId: string;
  readonly durationMs: number;
};

/**
 * 改音频条单个普通字段。`path` 白名单：`volume` / `loop` / `fadeIn` / `fadeOut` / `src`。
 * **禁写 `id`**（id 是引用键，改名只能 remove + add）、**禁写 `start` / `duration`**
 * （那是 `audio.move` / `audio.trim` 的语义，带越界校验，不能从补丁旁路进来）。
 * 越界视为 `VALIDATION` 失败，不静默忽略（数据保护③）。逆：`{ path, value: 原值 }`。
 */
export type AudioPatchCommand = {
  readonly kind: "audio.patch";
  readonly sceneId: string;
  readonly cueId: string;
  readonly path: string;
  readonly value: unknown;
};

/* ------------------------------------------------------------------ *
 * 元素（6）
 * ------------------------------------------------------------------ */

/** 插入元素（可带插入位 `index`）。逆：`element.remove{ sceneId, elementId }`。 */
export type ElementAddCommand = {
  readonly kind: "element.add";
  readonly sceneId: string;
  readonly element: Element;
  readonly index?: number;
};

/** 删除元素。逆：`element.add{ index, element: 快照 }`。 */
export type ElementRemoveCommand = {
  readonly kind: "element.remove";
  readonly sceneId: string;
  readonly elementId: string;
};

/** 重排元素层级。逆：`element.reorder{ ..., toIndex: 原索引 }`。 */
export type ElementReorderCommand = {
  readonly kind: "element.reorder";
  readonly sceneId: string;
  readonly elementId: string;
  readonly toIndex: number;
};

/**
 * 改元素包围盒：一次拖动一次写（T19/T30 口径），四值全 0–1 相对（D6）。
 * 逆：原 `transform`。
 */
export type ElementTransformCommand = {
  readonly kind: "element.transform";
  readonly sceneId: string;
  readonly elementId: string;
  readonly transform: Transform;
};

/**
 * 按 `path` 改单个普通字段。`path` 白名单：只许 `transform.*`、`name` 及
 * `type` 之外的普通字段；**禁止** `props`（只由 T27 写）/ `localAnim` / `id` / `type`，
 * 越界视为 `VALIDATION` 失败，不静默忽略（数据保护③）。逆：`{ path, value: 原值 }`。
 */
export type ElementPatchCommand = {
  readonly kind: "element.patch";
  readonly sceneId: string;
  readonly elementId: string;
  readonly path: string;
  readonly value: unknown;
};

/**
 * 富文本分段（E-03，第 28 条）。`runs: null` = 清除分段（回到整段一种样式）。
 *
 * 为什么单独一条命令而不是 `element.patch` 写 `runs`：`text` 是 `runs` 的拼接，
 * 两者必须同一次写入。从补丁旁路进来只会出现"分段改了、text 没改"的非法文档，
 * 而 `Doc` 的 superRefine 会在下一次 commit 时把整份文档判非法——用户看到的是
 * "改个字整个编辑器都不动了"。所以 `element.patch` 显式禁写 `runs`，写 `text`
 * 时顺手把 `runs` 摘掉（整段重写等于重新输入）。
 *
 * 命令携带的 `runs` **就是最终值**（整数组写），不做增量追加：
 * 增量命令在并发/撤销下要维护"第几段"的稳定标识，而分段是纯展示结构，没有 id。
 */
export type TextRunsCommand = {
  readonly kind: "text.runs";
  readonly sceneId: string;
  readonly elementId: string;
  /** `null` = 清除；非空数组的拼接即新的 `text` */
  readonly runs: NonNullable<TextElement["runs"]> | null;
};

/** 改元素标记位（锁定 / 隐藏）。逆：原 flags。 */
export type ElementFlagsCommand = {
  readonly kind: "element.flags";
  readonly sceneId: string;
  readonly elementId: string;
  readonly locked?: boolean;
  readonly hidden?: boolean;
};

/**
 * 强调动画（`A-03`）：给元素指定一个"在场期间反复做"的动作，`null` = 不做。
 *
 * 为什么是元素上的一个字段而不是关键帧轨：见 schema `EmphasisPreset` 上方注释——
 * 关键帧是绝对时间表，"一直重复"没有终止点，且会与入场/退场抢同一条属性轨。
 * 强调由引擎在求值时按周期调制（`packages/engine/src/resolve.ts` 的 `applyEmphasis`），
 * 所以这一条命令只改文档、不产生任何 `animation.*` 命令。
 *
 * 逆：`{ ...command, preset: 原 preset }`（原本没有该字段时逆为 `null`）。
 */
export type ElementEmphasisCommand = {
  readonly kind: "element.emphasis";
  readonly sceneId: string;
  readonly elementId: string;
  /** 预设名；`null` = 清除。schema 与引擎各自有一份取值来源，这里写一次字面量联合 */
  readonly preset: "pulse" | "shake" | "blink" | "float" | null;
};

/**
 * 整场成组名册的替换（E-08）。**整数组写**，不做增量：一个场景的组通常只有个位数，
 * 而增量命令（`group.add` / `group.member.add`…）会让"解散"变成一长串微命令，
 * 撤销要按十几次才回到成组前。
 *
 * 为什么组不单独出现在元素上：见 schema `SceneGroup` 上方注释（CHG-012：`group`
 * 不是元素类型）。组只解释"这些元素共用一段进出场"，真正的时序仍写在每个元素上，
 * 所以渲染器、引擎、导出管线全都不认识"组"这个概念。
 *
 * 传空数组 = 这一幕没有组（`groups` 键会被删掉，而不是留一个 `[]`）。
 * 逆：`{ ...command, groups: 原数组 }`（原本没有 `groups` 键时逆为 `[]`）。
 */
export type GroupSetCommand = {
  readonly kind: "group.set";
  readonly sceneId: string;
  readonly groups: readonly SceneGroup[];
};

/* ------------------------------------------------------------------ *
 * 动画轨（2）
 * ------------------------------------------------------------------ */

/**
 * 新增一条动画轨（T26-c1）。`keyframes` 整条带入，条数交给 schema（≥2）。
 * 逆：`animation.remove`。它是 `keyframe.*` 五条命令的前置——轨不存在时
 * `keyframe.add` 只能失败，这一点在 T27 就记着等本刀（旧文案「命令表无 animation.add」）。
 */
export type AnimationAddCommand = {
  readonly kind: "animation.add";
  readonly sceneId: string;
  readonly elementId: string;
  readonly property: AnimatableProperty;
  readonly keyframes: readonly SchemaKeyframe[];
};

/** 删除整条动画轨。逆：`animation.add{ keyframes: 原轨 }`。 */
export type AnimationRemoveCommand = {
  readonly kind: "animation.remove";
  readonly sceneId: string;
  readonly elementId: string;
  readonly property: AnimatableProperty;
};

/* ------------------------------------------------------------------ *
 * 关键帧（5）
 * ------------------------------------------------------------------ */

/** 新增关键帧。`property` 用 schema 的 `AnimatableProperty`（7 成员），不手写字符串。逆：`keyframe.remove`。 */
export type KeyframeAddCommand = {
  readonly kind: "keyframe.add";
  readonly sceneId: string;
  readonly elementId: string;
  readonly property: AnimatableProperty;
  readonly atMs: number;
  readonly value: unknown;
};

/** 删除关键帧（同 add 但无 `value`）。逆：`keyframe.add{ value: 原值 }`。 */
export type KeyframeRemoveCommand = {
  readonly kind: "keyframe.remove";
  readonly sceneId: string;
  readonly elementId: string;
  readonly property: AnimatableProperty;
  readonly atMs: number;
};

/**
 * 平移关键帧时间。`toMs` 若已有同属性关键帧 → `VALIDATION` 失败，
 * 不合并不覆盖（数据保护②）。逆：`keyframe.move{ ..., fromMs: toMs, toMs: fromMs }`。
 */
export type KeyframeMoveCommand = {
  readonly kind: "keyframe.move";
  readonly sceneId: string;
  readonly elementId: string;
  readonly property: AnimatableProperty;
  readonly fromMs: number;
  readonly toMs: number;
};

/** 改关键帧取值。逆：原 `value`。 */
export type KeyframeSetValueCommand = {
  readonly kind: "keyframe.setValue";
  readonly sceneId: string;
  readonly elementId: string;
  readonly property: AnimatableProperty;
  readonly atMs: number;
  readonly value: unknown;
};

/** 21 条命令的判别联合（按 kind 收窄）。 */
export type DocCommand =
  | AnimationAddCommand
  | AnimationRemoveCommand
  | AudioAddCommand
  | AudioMoveCommand
  | AudioPatchCommand
  | AudioRemoveCommand
  | AudioTrimCommand
  | CanvasSetCommand
  | SceneAddCommand
  | SceneRemoveCommand
  | SceneMoveCommand
  | SceneSplitCommand
  | SceneTrimCommand
  | SceneRenameCommand
  | SceneDuplicateCommand
  | SceneTransitionCommand
  | SceneDurationModeCommand
  | ElementAddCommand
  | ElementRemoveCommand
  | ElementReorderCommand
  | ElementTransformCommand
  | ElementPatchCommand
  | ElementFlagsCommand
  | ElementEmphasisCommand
  | TextRunsCommand
  | GroupSetCommand
  | KeyframeAddCommand
  | KeyframeRemoveCommand
  | KeyframeMoveCommand
  | KeyframeSetValueCommand
  | KeyframeSetEasingCommand;

/** 应用失败的分类（D8）。 */
export type CommandFailure = {
  readonly kind: "VALIDATION" | "NOT_FOUND";
  readonly message: string;
};

/** 应用结果：成功带新 `Doc`，失败带 `CommandFailure`，不抛异常（D8 / CHG-029 同向）。 */
export type CommandResult =
  | { readonly ok: true; readonly doc: Doc }
  | { readonly ok: false; readonly error: CommandFailure };

/** 应用命令的形状契约。实现归 T26 / T27：先 validate 再改，不合法返回 `ok:false`。 */
/**
 * 改场景时长模式（`T-06`）。`auto` 之后 `duration` 变成派生值：每次命令落地后
 * 由 app 层的 `planAutoDurations` 追加一条 `scene.trim` 它。
 *
 * 为什么单独一条命令而不是塞进 `scene.transition`：两者正交，混在一起会让
 * "只想换转场"的操作顺带改时长模式，撤销时也分不开。
 * 逆：`{ ...command, mode: 原 mode }`（原本没有该字段时逆为 "manual"）。
 */
export type SceneDurationModeCommand = {
  readonly kind: "scene.durationMode";
  readonly sceneId: string;
  readonly mode: "auto" | "manual";
};

export type ApplyCommand = (doc: Doc, command: DocCommand) => CommandResult;

/**
 * 从"改动前文档 + 命令"**推导**逆操作（D2），不是命令自带的 `undo()`。
 * 返回值三态（D3）：单条逆命令 / 命令序列（如 `scene.split` 的三条逆）/ `null`（不可逆）。
 * 本任务只声明此类型；推导实现归 T14 / T26 / T27。每条命令的具体逆见各自类型的注释。
 */
export type InvertCommand = (
  docBefore: Doc,
  command: DocCommand,
) => DocCommand | readonly DocCommand[] | null;

/* ------------------------------------------------------------------ *
 * 关键帧（5）
 * ------------------------------------------------------------------ */

/**
 * 缓动名。schema 只导出 `Easing` 枚举值、未导出类型别名，本包用 type-only
 * 依赖（不 import schema 运行值）故在此写一次；engine 的 `EasingName` 与本表同源，
 * 两侧都由 schema 枚举用例钉住。
 */
export type EasingName = "linear" | "easeIn" | "easeOut" | "easeInOut" | "spring";

/**
 * 改关键帧缓动（第 19 条，T11-b）。只替换 `easing`，`t` 与 `value` 不动；
 * `atMs` 与其他关键帧命令一致，为**相对元素起点的轨内时刻**。
 * 逆：`{ ...command, easing: 原 easing }`。
 */
export type KeyframeSetEasingCommand = {
  readonly kind: "keyframe.setEasing";
  readonly sceneId: string;
  readonly elementId: string;
  readonly property: AnimatableProperty;
  readonly atMs: number;
  readonly easing: EasingName;
};
