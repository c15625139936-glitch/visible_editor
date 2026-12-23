/**
 * 命令执行层（T26-a）：先校验再改，失败返回 ok:false，绝不抛（D8）。
 *
 * 截至 T-06，`COMMAND_KINDS` 与 `IMPLEMENTED_KINDS` 都是 30 条、`default` 收成 `never`；
 * `VALIDATION` 只剩「值域/约束不合法」一类，不再有「未实现」这一类。
 *
 * 值域与跨字段约束一律交给 schema 兜底（Scene.safeParse）：元素时间区间不得
 * 超出场景时长、关键帧必须严格递增，这两条已在 schema 的 superRefine 里，
 * 本层再写一遍只会形成两套口径。
 */
import { AudioCue, Canvas, LIMITS, Scene } from "@repo/schema";
import type { AnimatableProperty, Doc, Element, SceneGroup } from "@repo/schema";
import type {
  AnimationAddCommand,
  ElementEmphasisCommand,
  AnimationRemoveCommand,
  ApplyCommand,
  AudioAddCommand,
  AudioMoveCommand,
  AudioPatchCommand,
  AudioRemoveCommand,
  AudioTrimCommand,
  CanvasSetCommand,
  CommandKind,
  CommandResult,
  DocCommand,
  ElementAddCommand,
  ElementFlagsCommand,
  ElementPatchCommand,
  ElementRemoveCommand,
  ElementReorderCommand,
  ElementTransformCommand,
  GroupSetCommand,
  InvertCommand,
  KeyframeAddCommand,
  KeyframeMoveCommand,
  KeyframeRemoveCommand,
  KeyframeSetValueCommand,
  SceneAddCommand,
  SceneDuplicateCommand,
  SceneMoveCommand,
  SceneRemoveCommand,
  SceneRenameCommand,
  SceneSplitCommand,
  SceneDurationModeCommand,
  SceneTransitionCommand,
  SceneTrimCommand,
  KeyframeSetEasingCommand,
  TextRunsCommand,
} from "./commands";
import { duplicateElementIds } from "./ids";

/** 音频条补丁白名单：id 是引用键、start/duration 各走 move/trim，都不许从补丁进来 */
const AUDIO_PATCH_PATHS = new Set(["volume", "loop", "fadeIn", "fadeOut", "src"]);

/**
 * 根段禁写：props 只由 T27 写；localAnim / id / type 不可经补丁改；
 * `runs` 只能走 `text.runs`——它必须与 `text` 同一次写入（E-03）。
 */
const FORBIDDEN_ROOTS = new Set(["props", "localAnim", "id", "type", "runs"]);

export const IMPLEMENTED_KINDS = [
  "animation.add",
  "animation.remove",
  "audio.add",
  "audio.move",
  "audio.patch",
  "audio.remove",
  "audio.trim",
  "canvas.set",
  "element.add",
  "element.flags",
  "element.patch",
  "element.remove",
  "element.reorder",
  "element.transform",
  "group.set",
  "keyframe.add",
  "keyframe.move",
  "keyframe.remove",
  "keyframe.setValue",
  "keyframe.setEasing",
  "scene.add",
  "scene.duplicate",
  "scene.move",
  "scene.remove",
  "scene.rename",
  "scene.split",
  "scene.trim",
  "scene.transition",
  "scene.durationMode",
  "text.runs",
  "element.emphasis",
] as const satisfies readonly CommandKind[];

function splitPath(path: string): { head: string; tail: string | null } {
  const dot = path.indexOf(".");
  if (dot < 0) return { head: path, tail: null };
  const head = path.slice(0, dot);
  const tail = path.slice(dot + 1);
  if (tail === "" || tail.includes(".")) throw new Error(`路径只支持最多两层：${path}`);
  return { head, tail };
}

/** 结构共享的点分赋值：只换被触到的两层对象 */
function setAtPath(element: Element, path: string, value: unknown): Element {
  const { head, tail } = splitPath(path);
  if (tail === null) return { ...element, [head]: value } as Element;
  const nested = (element as unknown as Record<string, unknown>)[head];
  if (typeof nested !== "object" || nested === null) throw new Error(`路径 ${path} 的中段不是对象`);
  return { ...element, [head]: { ...(nested as Record<string, unknown>), [tail]: value } } as Element;
}

function getAtPath(element: Element, path: string): unknown {
  const { head, tail } = splitPath(path);
  const value = (element as unknown as Record<string, unknown>)[head];
  if (tail === null) return value;
  if (typeof value !== "object" || value === null) return undefined;
  return (value as Record<string, unknown>)[tail];
}

function fail(kind: "VALIDATION" | "NOT_FOUND", message: string): CommandResult {
  return { ok: false, error: { kind, message } };
}

function replaceScene(doc: Doc, scene: Scene): Doc {
  const index = doc.scenes.findIndex((item) => item.id === scene.id);
  if (index < 0) return doc;
  const scenes = doc.scenes.slice();
  scenes[index] = scene;
  return { ...doc, scenes };
}

function acceptScene(doc: Doc, scene: Scene): CommandResult {
  const check = Scene.safeParse(scene);
  if (!check.success) return fail("VALIDATION", check.error.issues[0]?.message ?? "场景校验失败");
  return { ok: true, doc: replaceScene(doc, scene) };
}

/**
 * 改画布尺寸（T26-b）。只换 `canvas` 两个整数：元素坐标是 0–1 相对值，
 * 尺寸一变就整体重算，因此不需要动任何元素。
 * 尺寸没变时原样返回同一个 doc（不产生空提交）。
 */
function applyCanvasSet(doc: Doc, command: CanvasSetCommand): CommandResult {
  if (!Number.isInteger(command.width) || !Number.isInteger(command.height)) {
    return fail("VALIDATION", `画布宽高必须是整数：${command.width}×${command.height}`);
  }
  if (command.width === doc.canvas.width && command.height === doc.canvas.height) {
    return { ok: true, doc };
  }
  const check = Canvas.safeParse({ ...doc.canvas, width: command.width, height: command.height });
  if (!check.success) return fail("VALIDATION", check.error.issues[0]?.message ?? "画布尺寸校验失败");
  return { ok: true, doc: { ...doc, canvas: check.data } };
}

/**
 * 移动场景顺序。`toIndex` 是移动后的最终下标（0 基）。
 * 只重排 `scenes`，不动场景内部字段，因此不需要 `Scene.safeParse`。
 */
function applySceneMove(doc: Doc, command: SceneMoveCommand): CommandResult {
  const fromIndex = doc.scenes.findIndex((item) => item.id === command.sceneId);
  if (fromIndex < 0) return fail("NOT_FOUND", `场景不存在：${command.sceneId}`);
  if (command.toIndex < 0 || command.toIndex >= doc.scenes.length) {
    return fail("VALIDATION", `目标下标越界：${command.toIndex}（共 ${doc.scenes.length} 条）`);
  }
  if (command.toIndex === fromIndex) return fail("VALIDATION", "目标下标与原地相同");

  const scenes = doc.scenes.slice();
  const moved = scenes.splice(fromIndex, 1)[0];
  if (moved === undefined) return fail("NOT_FOUND", `场景不存在：${command.sceneId}`);
  scenes.splice(command.toIndex, 0, moved);
  return { ok: true, doc: { ...doc, scenes } };
}

/**
 * 重排元素层级。绘制顺序由 engine 按 `zIndex` 稳定升序决定（SceneRenderer 不再排序），
 * 只挪数组顺序在画布上看不出变化，所以同时把 `zIndex` 归一为数组下标。
 *
 * 已知缺口：命令形状被 T03 冻结成 `{sceneId, elementId, toIndex}`，装不下原 zIndex 快照，
 * 因此逆命令只保证**顺序**恢复，zIndex 字面值会归一化。要字面值级可逆须改 T03 契约，另立项。
 */
/**
 * 插入元素（T26-b7）。`index?` 省略即追加到末尾。数组顺序是真相，
 * 插入后 `zIndex` 按数组下标重排（与 element.reorder 同一口径）。
 * 命令要求调用方给「完整元素」（含 schema 默认项），与 scene.add 同构。
 */
function applyElementAdd(doc: Doc, command: ElementAddCommand): CommandResult {
  const scene = doc.scenes.find((item) => item.id === command.sceneId);
  if (scene === undefined) return fail("NOT_FOUND", `场景不存在：${command.sceneId}`);
  const count = scene.elements.length;
  const index = command.index ?? count;
  if (!Number.isInteger(index) || index < 0 || index > count) {
    return fail("VALIDATION", `插入位置越界：${index}（0–${count}）`);
  }
  if (scene.elements.some((item) => item.id === command.element.id)) {
    return fail("VALIDATION", `元素 id 已存在：${command.element.id}`);
  }
  const elements = scene.elements.slice();
  elements.splice(index, 0, command.element);
  const renumbered = elements.map((item, i) => (item.zIndex === i ? item : { ...item, zIndex: i }));
  return acceptScene(doc, { ...scene, elements: renumbered });
}

/**
 * 删除元素（T26-b8）。必须级联删掉指向它的动画轨：Scene 的 superRefine 要求
 * track.targetId 指向存在的元素，不级联文档当场非法。
 * 数组顺序是真相，删后 zIndex 按下标重排（与 element.add / element.reorder 同口径）。
 * 逆命令是数组（处置 B，T26-c1）：`element.add` 打头放回元素，随后被级联删掉的每条轨
 * 各跟一条 `animation.add{ keyframes: 原轨 }`，撤销后动画不丢。
 */
function applyElementRemove(doc: Doc, command: ElementRemoveCommand): CommandResult {
  const scene = doc.scenes.find((item) => item.id === command.sceneId);
  if (scene === undefined) return fail("NOT_FOUND", `场景不存在：${command.sceneId}`);
  const index = scene.elements.findIndex((item) => item.id === command.elementId);
  if (index < 0) return fail("NOT_FOUND", `元素不存在：${command.elementId}`);
  const elements = scene.elements.slice();
  elements.splice(index, 1);
  const renumbered = elements.map((item, i) => (item.zIndex === i ? item : { ...item, zIndex: i }));
  const animations = scene.animations.filter((track) => track.targetId !== command.elementId);
  return acceptScene(doc, { ...scene, elements: renumbered, animations });
}

function applyElementReorder(doc: Doc, command: ElementReorderCommand): CommandResult {
  const scene = doc.scenes.find((item) => item.id === command.sceneId);
  if (scene === undefined) return fail("NOT_FOUND", `场景不存在：${command.sceneId}`);
  const fromIndex = scene.elements.findIndex((item) => item.id === command.elementId);
  if (fromIndex < 0) return fail("NOT_FOUND", `元素不存在：${command.elementId}`);
  const count = scene.elements.length;
  if (command.toIndex < 0 || command.toIndex >= count) {
    return fail("VALIDATION", `目标下标越界：${command.toIndex}（共 ${count} 个元素）`);
  }
  if (command.toIndex === fromIndex) return fail("VALIDATION", "目标下标与原地相同");

  const elements = scene.elements.slice();
  const moved = elements.splice(fromIndex, 1)[0];
  if (moved === undefined) return fail("NOT_FOUND", `元素不存在：${command.elementId}`);
  elements.splice(command.toIndex, 0, moved);

  const renumbered = elements.map((element, index) =>
    element.zIndex === index ? element : { ...element, zIndex: index },
  );
  return acceptScene(doc, { ...scene, elements: renumbered });
}

/** 整块替换四值：命令表里早有这个 kind，实现层一直缺（T16-i 补齐） */
function applyElementTransform(doc: Doc, command: ElementTransformCommand): CommandResult {
  const scene = doc.scenes.find((item) => item.id === command.sceneId);
  if (scene === undefined) return fail("NOT_FOUND", `场景不存在：${command.sceneId}`);
  const index = scene.elements.findIndex((item) => item.id === command.elementId);
  const element = index < 0 ? undefined : scene.elements[index];
  if (element === undefined) return fail("NOT_FOUND", `元素不存在：${command.elementId}`);

  const { x, y, w, h } = command.transform;
  for (const value of [x, y, w, h]) {
    if (!Number.isFinite(value)) return fail("VALIDATION", "transform 四值必须是有限数");
    if (value < 0 || value > 1) return fail("VALIDATION", "transform 四值必须在 0–1 之间");
  }
  if (w <= 0 || h <= 0) return fail("VALIDATION", "transform 宽高必须大于 0");

  const next: Element = { ...element, transform: { ...element.transform, x, y, width: w, height: h } };
  const elements = scene.elements.slice();
  elements[index] = next;
  return acceptScene(doc, { ...scene, elements });
}

/**
 * 改元素标记（T26-b6 / T49）。`locked` 与 `hidden` 都是 baseFields 成员（四型共有）。
 *
 * T49 前 `hidden` 是被明确拒绝的（当时 schema 没有该字段）：那时传入即 VALIDATION，
 * 不静默忽略——静默忽略会造成「UI 显示已隐藏、画布照旧」的假成功。
 * schema 补上字段后这条拒绝自然消失；两个标记可以一次改完，也可以只改一个。
 */
function applyElementFlags(doc: Doc, command: ElementFlagsCommand): CommandResult {
  const scene = doc.scenes.find((item) => item.id === command.sceneId);
  if (scene === undefined) return fail("NOT_FOUND", `场景不存在：${command.sceneId}`);
  const index = scene.elements.findIndex((item) => item.id === command.elementId);
  const element = scene.elements[index];
  if (index < 0 || element === undefined) return fail("NOT_FOUND", `元素不存在：${command.elementId}`);
  if (command.locked === undefined && command.hidden === undefined) {
    return fail("VALIDATION", "element.flags 至少要给一个标记");
  }
  const nextLocked = command.locked ?? element.locked;
  const nextHidden = command.hidden ?? element.hidden;
  // 值没变就不落库：否则「点一下已锁定的元素」会白压一格历史（与 T26-c3 同一判据）
  if (nextLocked === element.locked && nextHidden === element.hidden) return { ok: true, doc };
  const elements = scene.elements.slice();
  // hidden 是 optional 字段：不传时不能写成 `hidden: undefined`
  //（exactOptionalPropertyTypes 会把它当成"有键但值非法"）
  elements[index] = {
    ...element,
    locked: nextLocked,
    ...(nextHidden === undefined ? {} : { hidden: nextHidden }),
  };
  return acceptScene(doc, { ...scene, elements });
}

/**
 * 强调动画（`A-03`）。只写元素上的 `emphasis` 字段，不改任何 `animations` 轨。
 *
 * 与前几刀同一口径：**值没变就不落库**（`preset` 相同直接返回原 doc），否则重复点同一个
 * 按钮会白压一格历史。`null` 是"清除"：把键删掉，而不是写一个 `emphasis: null`
 * ——否则老文档形态与新文档形态会分叉。
 */
function applyElementEmphasis(doc: Doc, command: ElementEmphasisCommand): CommandResult {
  const scene = doc.scenes.find((item) => item.id === command.sceneId);
  if (scene === undefined) return fail("NOT_FOUND", `场景不存在：${command.sceneId}`);
  const index = scene.elements.findIndex((item) => item.id === command.elementId);
  const element = scene.elements[index];
  if (index < 0 || element === undefined) return fail("NOT_FOUND", `元素不存在：${command.elementId}`);

  const current = element.emphasis ?? null;
  if (current === command.preset) return { ok: true, doc };

  const elements = scene.elements.slice();
  if (command.preset === null) {
    const { emphasis: _dropped, ...rest } = element;
    elements[index] = rest as Element;
  } else {
    elements[index] = { ...element, emphasis: command.preset };
  }
  return acceptScene(doc, { ...scene, elements });
}

function applyElementPatch(doc: Doc, command: ElementPatchCommand): CommandResult {
  const scene = doc.scenes.find((item) => item.id === command.sceneId);
  if (scene === undefined) return fail("NOT_FOUND", `场景不存在：${command.sceneId}`);
  const index = scene.elements.findIndex((item) => item.id === command.elementId);
  const element = index < 0 ? undefined : scene.elements[index];
  if (element === undefined) return fail("NOT_FOUND", `元素不存在：${command.elementId}`);

  const root = command.path.split(".")[0] ?? "";
  if (FORBIDDEN_ROOTS.has(root)) return fail("VALIDATION", `路径禁写：${command.path}`);

  let next: Element;
  try {
    next = setAtPath(element, command.path, command.value);
  } catch (error) {
    return fail("VALIDATION", error instanceof Error ? error.message : String(error));
  }
  // 整段改字 = 重新输入：分段的字符切分已经没有意义，留着只会让 runs 与 text
  // 对不上（Doc 会判非法）。所以顺手把 runs 摘掉，回到整段一种样式。
  if (command.path === "text") next = withoutRuns(next);

  const elements = scene.elements.slice();
  elements[index] = next;
  return acceptScene(doc, { ...scene, elements });
}

/** 摘掉 `runs` 键本身（不是置 undefined）：文档要能原样 JSON 往返 */
function withoutRuns(element: Element): Element {
  if (element.type !== "text" || element.runs === undefined) return element;
  const { runs: _dropped, ...rest } = element;
  return rest as Element;
}

/**
 * 分段是否逐字段相同（幂等判定）。
 *
 * 按键集合比较而不是 `JSON.stringify`：同一次点击可能产出"显式 false"与"没写这个键"
 * 两种等价形态，字符串比较会把它判成变化，撤销栈就多一步空操作。
 */
function sameRuns(
  a: readonly unknown[] | undefined,
  b: readonly Record<string, unknown>[],
): boolean {
  if (!Array.isArray(a) || a.length !== b.length) return false;
  for (let i = 0; i < b.length; i += 1) {
    const left = a[i];
    const right = b[i];
    if (typeof left !== "object" || left === null || right === undefined) return false;
    const record = left as Record<string, unknown>;
    const keys = new Set([...Object.keys(record), ...Object.keys(right)]);
    for (const key of keys) {
      if (record[key] !== right[key]) return false;
    }
  }
  return true;
}

type AnimationTrack = Scene["animations"][number];
type Keyframe = AnimationTrack["keyframes"][number];

function trackOf(
  scene: Scene,
  elementId: string,
  property: AnimatableProperty,
): { index: number; track: AnimationTrack } | null {
  const index = scene.animations.findIndex(
    (item) => item.targetId === elementId && item.property === property,
  );
  const track = index < 0 ? undefined : scene.animations[index];
  if (track === undefined) return null;
  return { index, track };
}

function replaceTrack(scene: Scene, index: number, track: AnimationTrack): Scene {
  const animations = scene.animations.slice();
  animations[index] = track;
  return { ...scene, animations };
}

function frameAt(track: AnimationTrack, atMs: number): number {
  return track.keyframes.findIndex((frame) => frame.t === atMs);
}

/**
 * 建轨（T26-c1）。schema 要求 `keyframes.min(2)`，这里先拦一次给出中文原因——
 * 否则 `acceptScene` 只会吐出 zod 的第一条 issue，指针落在数组长度而非命令字段上。
 */
function applyTextRuns(doc: Doc, command: TextRunsCommand): CommandResult {
  const scene = doc.scenes.find((item) => item.id === command.sceneId);
  if (scene === undefined) return fail("NOT_FOUND", `场景不存在：${command.sceneId}`);
  const index = scene.elements.findIndex((item) => item.id === command.elementId);
  const element = index < 0 ? undefined : scene.elements[index];
  if (element === undefined) return fail("NOT_FOUND", `元素不存在：${command.elementId}`);
  if (element.type !== "text") {
    return fail("VALIDATION", `分段只能写在文字元素上：${command.elementId} 是 ${element.type}`);
  }

  let next: Element;
  if (command.runs === null) {
    // 幂等：本来就没有分段，清除命令不该压一层空历史
    if (element.runs === undefined) return { ok: true, doc };
    next = withoutRuns(element);
  } else {
    if (command.runs.length === 0) return fail("VALIDATION", "分段至少要有一段");
    const runs = command.runs.map((run) => ({ ...run }));
    const text = runs.map((run) => run.text).join("");
    // 同值重复不发新 doc：UI 每次失焦都会提交一次，含糊地"总是新对象"会让撤销栈灌满空步
    if (sameRuns(element.runs, runs) && element.text === text) return { ok: true, doc };
    next = { ...element, runs, text };
  }

  const elements = scene.elements.slice();
  elements[index] = next;
  return acceptScene(doc, { ...scene, elements });
}

/**
 * 换掉整场的组名册（E-08）。三件必须在这里挡住的事：
 * 1. 成员元素不存在 —— schema 的 superRefine 也查，但那里报"场景校验失败"，
 *    面板拿不到"是哪个元素"；这里给出一条能直接显示给用户的句子；
 * 2. 同一元素进两个组 —— 同上，提前挡；
 * 3. 与现值完全相同 —— 返回同一个 doc，不产生空历史步。
 */
function applyGroupSet(doc: Doc, command: GroupSetCommand): CommandResult {
  const scene = doc.scenes.find((item) => item.id === command.sceneId);
  if (scene === undefined) return fail("NOT_FOUND", `场景不存在：${command.sceneId}`);

  const elementIds = new Set(scene.elements.map((element) => element.id));
  const owners = new Map<string, string>();
  for (const group of command.groups) {
    for (const member of group.members) {
      if (!elementIds.has(member.elementId)) {
        return fail("NOT_FOUND", `组 ${group.id} 的成员元素不存在：${member.elementId}`);
      }
      const owner = owners.get(member.elementId);
      if (owner !== undefined) {
        return fail("VALIDATION", `元素 ${member.elementId} 同时属于组 ${owner} 与组 ${group.id}`);
      }
      owners.set(member.elementId, group.id);
    }
  }

  const next = command.groups.map((group) => ({ ...group, members: group.members.map((member) => ({ ...member })) }));
  const current = scene.groups ?? [];
  if (sameGroups(current, next)) return { ok: true, doc };

  if (next.length === 0) {
    const { groups: _dropped, ...rest } = scene;
    return acceptScene(doc, rest as Scene);
  }
  return acceptScene(doc, { ...scene, groups: next });
}

function sameGroups(a: readonly SceneGroup[], b: readonly SceneGroup[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const left = a[i];
    const right = b[i];
    if (left === undefined || right === undefined) return false;
    if (left.id !== right.id || left.name !== right.name) return false;
    if (
      left.timing.start !== right.timing.start ||
      left.timing.duration !== right.timing.duration
    ) {
      return false;
    }
    if (left.members.length !== right.members.length) return false;
    for (let j = 0; j < left.members.length; j += 1) {
      const lm = left.members[j];
      const rm = right.members[j];
      if (lm === undefined || rm === undefined) return false;
      if (
        lm.elementId !== rm.elementId ||
        lm.timing.start !== rm.timing.start ||
        lm.timing.duration !== rm.timing.duration
      ) {
        return false;
      }
    }
  }
  return true;
}

function applyAnimationAdd(doc: Doc, command: AnimationAddCommand): CommandResult {
  if (command.keyframes.length < 2) {
    return fail("VALIDATION", "动画轨至少 2 个关键帧（schema keyframes.min(2)）");
  }
  const scene = doc.scenes.find((item) => item.id === command.sceneId);
  if (scene === undefined) return fail("NOT_FOUND", `场景不存在：${command.sceneId}`);
  if (!scene.elements.some((item) => item.id === command.elementId)) {
    return fail("NOT_FOUND", `元素不存在：${command.elementId}`);
  }
  if (trackOf(scene, command.elementId, command.property) !== null) {
    return fail("VALIDATION", `动画轨已存在：${command.elementId}/${command.property}`);
  }
  const track: Scene["animations"][number] = {
    targetId: command.elementId,
    property: command.property,
    keyframes: [...command.keyframes],
  };
  return acceptScene(doc, { ...scene, animations: [...scene.animations, track] });
}

/** 删整条轨。逆命令 `animation.add` 带的是整条轨，所以这条删得干净、也补得回来。 */
function applyAnimationRemove(doc: Doc, command: AnimationRemoveCommand): CommandResult {
  const scene = doc.scenes.find((item) => item.id === command.sceneId);
  if (scene === undefined) return fail("NOT_FOUND", `场景不存在：${command.sceneId}`);
  const found = trackOf(scene, command.elementId, command.property);
  if (found === null) {
    return fail("NOT_FOUND", `动画轨不存在：${command.elementId}/${command.property}`);
  }
  const animations = scene.animations.filter((_, i) => i !== found.index);
  return acceptScene(doc, { ...scene, animations });
}

/**
 * 新增关键帧。轨道不存在 → NOT_FOUND，因为建轨是 `animation.add` 的活（T26-c1 已落地）：
 * schema 要求轨道至少 2 帧，单靠 add 一条也造不出新轨。新帧 easing 固定 linear（schema 默认）。
 */
function applyKeyframeAdd(doc: Doc, command: KeyframeAddCommand): CommandResult {
  if (typeof command.value !== "number") return fail("VALIDATION", "关键帧 value 必须是数字");
  const scene = doc.scenes.find((item) => item.id === command.sceneId);
  if (scene === undefined) return fail("NOT_FOUND", `场景不存在：${command.sceneId}`);
  if (!scene.elements.some((item) => item.id === command.elementId)) {
    return fail("NOT_FOUND", `元素不存在：${command.elementId}`);
  }
  const found = trackOf(scene, command.elementId, command.property);
  if (found === null) {
    return fail("NOT_FOUND", `动画轨不存在，请先 animation.add：${command.elementId}/${command.property}`);
  }
  if (frameAt(found.track, command.atMs) >= 0) {
    return fail("VALIDATION", `该时间已有关键帧：${command.atMs}ms`);
  }
  const keyframes = found.track.keyframes.slice();
  const insertAt = keyframes.findIndex((frame) => frame.t > command.atMs);
  const frame = { t: command.atMs, value: command.value, easing: "linear" } as unknown as Keyframe;
  keyframes.splice(insertAt < 0 ? keyframes.length : insertAt, 0, frame);
  return acceptScene(doc, replaceTrack(scene, found.index, { ...found.track, keyframes }));
}

/** 删除关键帧。剩 1 帧会被 schema 的 min(2) 拒，这里先显式拦，报错信息更具体。 */
function applyKeyframeRemove(doc: Doc, command: KeyframeRemoveCommand): CommandResult {
  const scene = doc.scenes.find((item) => item.id === command.sceneId);
  if (scene === undefined) return fail("NOT_FOUND", `场景不存在：${command.sceneId}`);
  const found = trackOf(scene, command.elementId, command.property);
  if (found === null) return fail("NOT_FOUND", `动画轨不存在：${command.elementId}/${command.property}`);
  const frameIndex = frameAt(found.track, command.atMs);
  if (frameIndex < 0) return fail("NOT_FOUND", `关键帧不存在：${command.atMs}ms`);
  if (found.track.keyframes.length - 1 < 2) {
    return fail("VALIDATION", "删到少于 2 条关键帧会被 schema 拒绝（轨道至少 2 帧）");
  }
  const keyframes = found.track.keyframes.slice();
  keyframes.splice(frameIndex, 1);
  return acceptScene(doc, replaceTrack(scene, found.index, { ...found.track, keyframes }));
}

/** 改关键帧取值。value 必须是数字，先于 schema 拦，错误信息带路径上下文。 */
function applyKeyframeSetValue(doc: Doc, command: KeyframeSetValueCommand): CommandResult {
  if (typeof command.value !== "number") return fail("VALIDATION", "关键帧 value 必须是数字");
  const scene = doc.scenes.find((item) => item.id === command.sceneId);
  if (scene === undefined) return fail("NOT_FOUND", `场景不存在：${command.sceneId}`);
  const found = trackOf(scene, command.elementId, command.property);
  if (found === null) return fail("NOT_FOUND", `动画轨不存在：${command.elementId}/${command.property}`);
  const frameIndex = frameAt(found.track, command.atMs);
  const frame = frameIndex < 0 ? undefined : found.track.keyframes[frameIndex];
  if (frame === undefined) return fail("NOT_FOUND", `关键帧不存在：${command.atMs}ms`);
  const keyframes = found.track.keyframes.slice();
  keyframes[frameIndex] = { ...frame, value: command.value };
  return acceptScene(doc, replaceTrack(scene, found.index, { ...found.track, keyframes }));
}

function applyKeyframeMove(doc: Doc, command: KeyframeMoveCommand): CommandResult {
  if (command.fromMs === command.toMs) return fail("VALIDATION", "起点与目标相同");
  const scene = doc.scenes.find((item) => item.id === command.sceneId);
  if (scene === undefined) return fail("NOT_FOUND", `场景不存在：${command.sceneId}`);

  const trackIndex = scene.animations.findIndex(
    (track) => track.targetId === command.elementId && track.property === command.property,
  );
  const track = trackIndex < 0 ? undefined : scene.animations[trackIndex];
  if (track === undefined) return fail("NOT_FOUND", `动画轨不存在：${command.elementId}/${command.property}`);
  if (track.keyframes.some((frame) => frame.t === command.toMs)) {
    return fail("VALIDATION", `目标时间已有关键帧：${command.toMs}ms`);
  }
  const frameIndex = track.keyframes.findIndex((frame) => frame.t === command.fromMs);
  const moved = frameIndex < 0 ? undefined : track.keyframes[frameIndex];
  if (moved === undefined) return fail("NOT_FOUND", `关键帧不存在：${command.fromMs}ms`);

  const keyframes = track.keyframes.slice();
  keyframes[frameIndex] = { ...moved, t: command.toMs };
  for (let i = 1; i < keyframes.length; i += 1) {
    const prev = keyframes[i - 1];
    const cur = keyframes[i];
    if (prev === undefined || cur === undefined) continue;
    if (cur.t <= prev.t) return fail("VALIDATION", "平移后关键帧不再严格递增");
  }

  const animations = scene.animations.slice();
  animations[trackIndex] = { ...track, keyframes };
  return acceptScene(doc, { ...scene, animations });
}

/**
 * 改场景名（T26-b5）。`name` 在 Scene schema 有 1–120 长度约束，
 * 因此必须走 acceptScene（safeParse + replaceScene），
 * 不能照搬 scene.move 那种「只重排、不动字段所以不必 parse」。
 * 名字没变时原样返回同一个 doc，不产生空提交。
 */
function applySceneRename(doc: Doc, command: SceneRenameCommand): CommandResult {
  const scene = doc.scenes.find((item) => item.id === command.sceneId);
  if (scene === undefined) return fail("NOT_FOUND", `场景不存在：${command.sceneId}`);
  if (command.name === scene.name) return { ok: true, doc };
  if (command.name.trim().length === 0) return fail("VALIDATION", "场景名不能为空白");
  return acceptScene(doc, { ...scene, name: command.name });
}

/**
 * 改 / 清场景转场（A-05）。
 *
 * 两种情况的"没变化"判定必须写清楚，否则重复点同一个选项会制造空历史：
 * - 目标有转场：与现存的 `kind` + `durationMs` 都相同 → 原样返回；
 * - 目标是清除（`null`）：现存本来就没有 → 原样返回。
 *
 * 转场时长超过场景时长不在这里单独拦：`acceptScene` 跑一次 `Scene.safeParse`，
 * `Scene.superRefine` 会把这条拒掉并给出人话错误（两处都写等于两份校验）。
 */
/**
 * 改时长模式（`T-06`）。只写这一个字段：`auto` 之后 `duration` 由 app 层的
 * `planAutoDurations` 按内容重算，不在命令层算——命令层算的话，同一批里
 * "先改元素时序、再自动算时长"就要排序，而 app 层本来就有"命令全部落地后
 * 再统一收尾"的位置。
 *
 * 切到 `manual` 时原样保留当前 `duration`：作者看到的画面不变，只是接下来
 * 可以自己拉长压短。
 */
function applySceneDurationMode(doc: Doc, command: SceneDurationModeCommand): CommandResult {
  const scene = doc.scenes.find((item) => item.id === command.sceneId);
  if (scene === undefined) return fail("NOT_FOUND", `场景不存在：${command.sceneId}`);
  const current = scene.durationMode ?? "manual";
  if (current === command.mode) return { ok: true, doc };
  if (command.mode === "manual") {
    if (scene.durationMode === undefined) return { ok: true, doc };
    const { durationMode: _dropped, ...rest } = scene;
    return acceptScene(doc, rest as Scene);
  }
  return acceptScene(doc, { ...scene, durationMode: "auto" });
}

function applySceneTransition(doc: Doc, command: SceneTransitionCommand): CommandResult {
  const scene = doc.scenes.find((item) => item.id === command.sceneId);
  if (scene === undefined) return fail("NOT_FOUND", `场景不存在：${command.sceneId}`);
  const current = scene.transition;
  const next = command.transition;
  if (next === null) {
    if (current === undefined) return { ok: true, doc };
    const { transition: _dropped, ...rest } = scene;
    return acceptScene(doc, rest as Scene);
  }
  if (current !== undefined && current.kind === next.kind && current.durationMs === next.durationMs) {
    return { ok: true, doc };
  }
  return acceptScene(doc, { ...scene, transition: next });
}

function applySceneTrim(doc: Doc, command: SceneTrimCommand): CommandResult {
  const scene = doc.scenes.find((item) => item.id === command.sceneId);
  if (scene === undefined) return fail("NOT_FOUND", `场景不存在：${command.sceneId}`);
  const next = command.durationMs;
  if (!Number.isInteger(next) || next < LIMITS.minSceneMs || next > LIMITS.maxSceneMs) {
    return fail("VALIDATION", `场景时长须是 ${LIMITS.minSceneMs}–${LIMITS.maxSceneMs} 之间的整数：${next}`);
  }
  if (next === scene.duration) return { ok: true, doc };
  if (next > scene.duration) return acceptScene(doc, { ...scene, duration: next });

  const blockers: string[] = [];
  for (const element of scene.elements) {
    if (element.timing.start >= next) blockers.push(`元素 ${element.id} 起点 ${element.timing.start}ms`);
  }
  for (const cue of scene.audio) {
    if (cue.loop) continue;
    if (cue.start + cue.duration > next) blockers.push(`音频 ${cue.id} 区间 ${cue.start}–${cue.start + cue.duration}ms`);
  }
  if (blockers.length > 0) {
    return fail("VALIDATION", `缩短到 ${next}ms 会越界：${blockers.join("、")}。起点越界的元素须先手动缩短；非循环音频越界的先用 audio.trim 缩短、起点越界的用 audio.move 后移`);
  }

  const elements = scene.elements.map((element) => {
    if (element.timing.start + element.timing.duration <= next) return element;
    return { ...element, timing: { ...element.timing, duration: next - element.timing.start } };
  });
  return acceptScene(doc, { ...scene, duration: next, elements });
}

/**
 * 复制场景（T26-b9）。元素必须换新 id：副本的动画轨 targetId 若仍指向旧元素，
 * Scene 的 superRefine 会报「动画轨指向不存在的元素」。
 * id 规则统一走 `duplicateElementIds`（`./ids.ts`）：基座取 newSceneId 前 56 字符、
 * 下标三位、总长 ≤ 64；元素 id 只需场景内唯一，后缀天然不重复。
 * 副本紧跟原场景之后；名字不自动加后缀（改名走 scene.rename）。
 */
function applySceneDuplicate(doc: Doc, command: SceneDuplicateCommand): CommandResult {
  const index = doc.scenes.findIndex((item) => item.id === command.sceneId);
  const scene = doc.scenes[index];
  if (index < 0 || scene === undefined) return fail("NOT_FOUND", `场景不存在：${command.sceneId}`);
  if (doc.scenes.some((item) => item.id === command.newSceneId)) {
    return fail("VALIDATION", `场景 id 已存在：${command.newSceneId}`);
  }
  const ids = duplicateElementIds(command.newSceneId, scene.elements);
  const elements = scene.elements.map((item) => ({ ...item, id: ids.get(item.id) ?? item.id }));
  const animations = scene.animations.map((track) => ({
    ...track,
    targetId: ids.get(track.targetId) ?? track.targetId,
  }));
  const check = Scene.safeParse({ ...scene, id: command.newSceneId, elements, animations });
  if (!check.success) return fail("VALIDATION", check.error.issues[0]?.message ?? "副本场景校验失败");
  const scenes = doc.scenes.slice();
  scenes.splice(index + 1, 0, check.data);
  return { ok: true, doc: { ...doc, scenes } };
}


/* ------------------------------------------------------------------ *
 * 音频条（TML-10）。schema 侧管线早就在搬 `scene.audio`（split / trim 都动它），
 * 这里缺的是"改 cue"的那几条命令——不是新命令域，只是补上编辑侧的写入口。
 * ------------------------------------------------------------------ */

function cueOf(scene: Scene, cueId: string): { index: number; cue: AudioCue } | null {
  const index = scene.audio.findIndex((item) => item.id === cueId);
  const cue = index < 0 ? undefined : scene.audio[index];
  if (cue === undefined) return null;
  return { index, cue };
}

function replaceCue(scene: Scene, index: number, cue: AudioCue): Scene {
  const audio = scene.audio.slice();
  audio[index] = cue;
  return { ...scene, audio };
}

/**
 * 新增音频条。cue 逐字段交给 `AudioCue.safeParse`（volume 0–1、src 须 URL、
 * fadeIn/fadeOut 须非负整数），"非循环音频不得越过场景末尾"那条交给
 * `acceptScene` 的 `Scene.safeParse`——同一条不变量只写一处。
 */
function applyAudioAdd(doc: Doc, command: AudioAddCommand): CommandResult {
  const scene = doc.scenes.find((item) => item.id === command.sceneId);
  if (scene === undefined) return fail("NOT_FOUND", `场景不存在：${command.sceneId}`);
  const index = command.index ?? scene.audio.length;
  if (!Number.isInteger(index) || index < 0 || index > scene.audio.length) {
    return fail("VALIDATION", `插入位置越界：${index}（0–${scene.audio.length}）`);
  }
  if (scene.audio.some((cue) => cue.id === command.cue.id)) {
    return fail("VALIDATION", `音频条 id 已存在：${command.cue.id}`);
  }
  if (scene.audio.length >= LIMITS.audioPerScene) {
    return fail("VALIDATION", `音频条已达上限 ${LIMITS.audioPerScene} 条`);
  }
  const check = AudioCue.safeParse(command.cue);
  if (!check.success) return fail("VALIDATION", check.error.issues[0]?.message ?? "音频条校验失败");
  const audio = scene.audio.slice();
  audio.splice(index, 0, check.data);
  return acceptScene(doc, { ...scene, audio });
}

/** 删除音频条。逆命令靠"快照 + 原下标"还原，口径与 `element.remove` 一致。 */
function applyAudioRemove(doc: Doc, command: AudioRemoveCommand): CommandResult {
  const scene = doc.scenes.find((item) => item.id === command.sceneId);
  if (scene === undefined) return fail("NOT_FOUND", `场景不存在：${command.sceneId}`);
  const index = scene.audio.findIndex((item) => item.id === command.cueId);
  if (index < 0) return fail("NOT_FOUND", `音频条不存在：${command.cueId}`);
  const audio = scene.audio.slice();
  audio.splice(index, 1);
  return acceptScene(doc, { ...scene, audio });
}

/** 移动起点。越过场景末尾时**报错而不是钳**——静默钳会让撤销还原不到原值。 */
function applyAudioMove(doc: Doc, command: AudioMoveCommand): CommandResult {
  const scene = doc.scenes.find((item) => item.id === command.sceneId);
  if (scene === undefined) return fail("NOT_FOUND", `场景不存在：${command.sceneId}`);
  const found = cueOf(scene, command.cueId);
  if (found === null) return fail("NOT_FOUND", `音频条不存在：${command.cueId}`);
  const next = command.startMs;
  if (!Number.isInteger(next) || next < 0) {
    return fail("VALIDATION", `起点须是非负整数毫秒：${next}`);
  }
  if (!found.cue.loop && next + found.cue.duration > scene.duration) {
    return fail(
      "VALIDATION",
      `音频条 ${found.cue.id} 会结束于 ${next + found.cue.duration}ms，超出场景时长 ${scene.duration}ms`,
    );
  }
  if (next === found.cue.start) return { ok: true, doc };
  return acceptScene(doc, replaceCue(scene, found.index, { ...found.cue, start: next }));
}

/** 裁时长。只改 `duration`，起点越界不在本命令的职责里（那是 `audio.move`）。 */
function applyAudioTrim(doc: Doc, command: AudioTrimCommand): CommandResult {
  const scene = doc.scenes.find((item) => item.id === command.sceneId);
  if (scene === undefined) return fail("NOT_FOUND", `场景不存在：${command.sceneId}`);
  const found = cueOf(scene, command.cueId);
  if (found === null) return fail("NOT_FOUND", `音频条不存在：${command.cueId}`);
  const next = command.durationMs;
  if (!Number.isInteger(next) || next < 1) {
    return fail("VALIDATION", `时长须是 ≥1 的整数毫秒：${next}`);
  }
  if (!found.cue.loop && found.cue.start + next > scene.duration) {
    return fail(
      "VALIDATION",
      `裁到 ${next}ms 会结束于 ${found.cue.start + next}ms，超出场景时长 ${scene.duration}ms（循环音频不受此限）`,
    );
  }
  if (next === found.cue.duration) return { ok: true, doc };
  return acceptScene(doc, replaceCue(scene, found.index, { ...found.cue, duration: next }));
}

/** 改单字段。白名单外一律 `VALIDATION`；值域交给 `AudioCue` / `Scene` 兜底。 */
function applyAudioPatch(doc: Doc, command: AudioPatchCommand): CommandResult {
  const scene = doc.scenes.find((item) => item.id === command.sceneId);
  if (scene === undefined) return fail("NOT_FOUND", `场景不存在：${command.sceneId}`);
  const found = cueOf(scene, command.cueId);
  if (found === null) return fail("NOT_FOUND", `音频条不存在：${command.cueId}`);
  if (!AUDIO_PATCH_PATHS.has(command.path)) {
    return fail(
      "VALIDATION",
      `路径禁写：${command.path}（音频条只许 ${[...AUDIO_PATCH_PATHS].join(" / ")}）`,
    );
  }
  const next = { ...found.cue, [command.path]: command.value } as AudioCue;
  return acceptScene(doc, replaceCue(scene, found.index, next));
}

function applySceneAdd(doc: Doc, command: SceneAddCommand): CommandResult {
  if (!Number.isInteger(command.index) || command.index < 0 || command.index > doc.scenes.length) {
    return fail("VALIDATION", `插入位置越界：${command.index}（0–${doc.scenes.length}）`);
  }
  if (doc.scenes.some((item) => item.id === command.scene.id)) {
    return fail("VALIDATION", `场景 id 已存在：${command.scene.id}`);
  }
  const check = Scene.safeParse(command.scene);
  if (!check.success) return fail("VALIDATION", check.error.issues[0]?.message ?? "场景校验失败");
  const scenes = doc.scenes.slice();
  scenes.splice(command.index, 0, check.data);
  return { ok: true, doc: { ...doc, scenes } };
}

function applySceneRemove(doc: Doc, command: SceneRemoveCommand): CommandResult {
  const index = doc.scenes.findIndex((item) => item.id === command.sceneId);
  if (index < 0) return fail("NOT_FOUND", `场景不存在：${command.sceneId}`);
  const scenes = doc.scenes.slice();
  scenes.splice(index, 1);
  return { ok: true, doc: { ...doc, scenes } };
}

function applySceneSplit(doc: Doc, command: SceneSplitCommand): CommandResult {
  const index = doc.scenes.findIndex((item) => item.id === command.sceneId);
  const scene = doc.scenes[index];
  if (index < 0 || scene === undefined) return fail("NOT_FOUND", `场景不存在：${command.sceneId}`);
  if (command.newSceneId === command.sceneId) return fail("VALIDATION", "新场景 id 不能与被拆分的场景相同");
  if (doc.scenes.some((item) => item.id === command.newSceneId)) {
    return fail("VALIDATION", `场景 id 已存在：${command.newSceneId}`);
  }
  const at = command.atLocalMs;
  if (!Number.isInteger(at)) return fail("VALIDATION", `切点必须是整数毫秒：${at}`);
  if (at < LIMITS.minSceneMs || scene.duration - at < LIMITS.minSceneMs) {
    return fail("VALIDATION", `两段时长都须 ≥ ${LIMITS.minSceneMs}ms：切点 ${at}ms、原时长 ${scene.duration}ms`);
  }

  const blockers: string[] = [];
  for (const element of scene.elements) {
    const end = element.timing.start + element.timing.duration;
    if (element.timing.start < at && end > at) blockers.push(`元素 ${element.id}`);
  }
  for (const cue of scene.audio) {
    if (cue.loop) blockers.push(`音频 ${cue.id}（loop）`);
    else if (cue.start < at && cue.start + cue.duration > at) blockers.push(`音频 ${cue.id}（跨切点）`);
  }
  if (blockers.length > 0) {
    return fail("VALIDATION", `切点 ${at}ms 处存在跨界对象，请先用 audio.move / audio.trim 或缩短元素后重试：${blockers.join("、")}`);
  }

  const leftElements = scene.elements.filter((element) => element.timing.start < at);
  const rightElements = scene.elements
    .filter((element) => element.timing.start >= at)
    .map((element) => ({ ...element, timing: { ...element.timing, start: element.timing.start - at } }));
  const leftIds = new Set(leftElements.map((element) => element.id));
  const rightIds = new Set(rightElements.map((element) => element.id));
  const left = {
    ...scene,
    duration: at,
    elements: leftElements,
    audio: scene.audio.filter((cue) => cue.start < at),
    animations: scene.animations.filter((track) => leftIds.has(track.targetId)),
  };
  const right = {
    ...scene,
    id: command.newSceneId,
    name: `${scene.name.slice(0, 114)}（续）`,
    duration: scene.duration - at,
    elements: rightElements,
    audio: scene.audio.filter((cue) => cue.start >= at).map((cue) => ({ ...cue, start: cue.start - at })),
    animations: scene.animations.filter((track) => rightIds.has(track.targetId)),
  };

  const leftCheck = Scene.safeParse(left);
  if (!leftCheck.success) return fail("VALIDATION", `左段校验失败：${leftCheck.error.issues[0]?.message ?? ""}`);
  const rightCheck = Scene.safeParse(right);
  if (!rightCheck.success) return fail("VALIDATION", `右段校验失败：${rightCheck.error.issues[0]?.message ?? ""}`);

  const scenes = doc.scenes.slice();
  scenes[index] = leftCheck.data;
  scenes.splice(index + 1, 0, rightCheck.data);
  return { ok: true, doc: { ...doc, scenes } };
}

export const applyCommand: ApplyCommand = (doc, command) => {
  switch (command.kind) {
    case "canvas.set":
      return applyCanvasSet(doc, command);
    case "audio.add":
      return applyAudioAdd(doc, command);
    case "audio.move":
      return applyAudioMove(doc, command);
    case "audio.patch":
      return applyAudioPatch(doc, command);
    case "audio.remove":
      return applyAudioRemove(doc, command);
    case "audio.trim":
      return applyAudioTrim(doc, command);
    case "element.patch":
      return applyElementPatch(doc, command);
    case "element.reorder":
      return applyElementReorder(doc, command);
    case "element.transform":
      return applyElementTransform(doc, command);
    case "element.add":
      return applyElementAdd(doc, command);
    case "element.remove":
      return applyElementRemove(doc, command);
    case "element.flags":
      return applyElementFlags(doc, command);
    case "element.emphasis":
      return applyElementEmphasis(doc, command);
    case "text.runs":
      return applyTextRuns(doc, command);
    case "group.set":
      return applyGroupSet(doc, command);
    case "scene.durationMode":
      return applySceneDurationMode(doc, command);
    case "scene.move":
      return applySceneMove(doc, command);
    case "scene.rename":
      return applySceneRename(doc, command);
    case "scene.trim":
      return applySceneTrim(doc, command);
    case "scene.add":
      return applySceneAdd(doc, command);
    case "scene.duplicate":
      return applySceneDuplicate(doc, command);
    case "scene.remove":
      return applySceneRemove(doc, command);
    case "scene.split":
      return applySceneSplit(doc, command);
    case "scene.transition":
      return applySceneTransition(doc, command);
    case "animation.add":
      return applyAnimationAdd(doc, command);
    case "animation.remove":
      return applyAnimationRemove(doc, command);
    case "keyframe.add":
      return applyKeyframeAdd(doc, command);
    case "keyframe.move":
      return applyKeyframeMove(doc, command);
    case "keyframe.remove":
      return applyKeyframeRemove(doc, command);
    case "keyframe.setValue":
      return applyKeyframeSetValue(doc, command);
    case "keyframe.setEasing":
      return applyKeyframeSetEasing(doc, command);
    default: {
      // 30 条 kind 全部落地：本分支已不可达，留作编译期兜底——
      // 将来新增 kind 忘加 case 时，这一行会直接报 TS 错（command 不是 never）
      const unreachable: never = command;
      return fail("VALIDATION", `命令尚未实现（T26-b / T27）：${String(unreachable)}`);
    }
  }
};

/** 逆命令只服务「撤销一致」验收；运行时撤销走 doc 快照对（T14-a D1） */
export const invertCommand: InvertCommand = (docBefore, command) => {
  if (command.kind === "text.runs") {
    const scene = docBefore.scenes.find((item) => item.id === command.sceneId);
    const element = scene?.elements.find((item) => item.id === command.elementId);
    if (element === undefined || element.type !== "text") return null;
    return { ...command, runs: element.runs === undefined ? null : element.runs.map((run) => ({ ...run })) };
  }
  if (command.kind === "element.emphasis") {
    const scene = docBefore.scenes.find((item) => item.id === command.sceneId);
    const element = scene?.elements.find((item) => item.id === command.elementId);
    if (element === undefined) return null;
    return { ...command, preset: element.emphasis ?? null };
  }
  if (command.kind === "scene.durationMode") {
    const scene = docBefore.scenes.find((item) => item.id === command.sceneId);
    if (scene === undefined) return null;
    return { ...command, mode: scene.durationMode ?? "manual" };
  }
  if (command.kind === "group.set") {
    const scene = docBefore.scenes.find((item) => item.id === command.sceneId);
    if (scene === undefined) return null;
    return { ...command, groups: scene.groups === undefined ? [] : scene.groups.map((group) => ({ ...group })) };
  }
  if (command.kind === "audio.add") {
    return { kind: "audio.remove", sceneId: command.sceneId, cueId: command.cue.id };
  }
  if (command.kind === "audio.remove") {
    const scene = docBefore.scenes.find((item) => item.id === command.sceneId);
    const index = scene === undefined ? -1 : scene.audio.findIndex((item) => item.id === command.cueId);
    const cue = index < 0 ? undefined : scene?.audio[index];
    if (cue === undefined || scene === undefined) return null;
    return { kind: "audio.add", sceneId: command.sceneId, cue, index };
  }
  if (command.kind === "audio.move") {
    const scene = docBefore.scenes.find((item) => item.id === command.sceneId);
    const found = scene === undefined ? null : cueOf(scene, command.cueId);
    if (found === null) return null;
    return { ...command, startMs: found.cue.start };
  }
  if (command.kind === "audio.trim") {
    const scene = docBefore.scenes.find((item) => item.id === command.sceneId);
    const found = scene === undefined ? null : cueOf(scene, command.cueId);
    if (found === null) return null;
    return { ...command, durationMs: found.cue.duration };
  }
  if (command.kind === "audio.patch") {
    const scene = docBefore.scenes.find((item) => item.id === command.sceneId);
    const found = scene === undefined ? null : cueOf(scene, command.cueId);
    if (found === null) return null;
    return { ...command, value: (found.cue as unknown as Record<string, unknown>)[command.path] };
  }
  if (command.kind === "canvas.set") {
    return { kind: "canvas.set", width: docBefore.canvas.width, height: docBefore.canvas.height };
  }
  if (command.kind === "element.patch") {
    const scene = docBefore.scenes.find((item) => item.id === command.sceneId);
    const element = scene?.elements.find((item) => item.id === command.elementId);
    if (element === undefined) return null;
    return { ...command, value: getAtPath(element, command.path) };
  }
  if (command.kind === "element.transform") {
    const scene = docBefore.scenes.find((item) => item.id === command.sceneId);
    const element = scene?.elements.find((item) => item.id === command.elementId);
    if (element === undefined) return null;
    const { x, y, width, height } = element.transform;
    return {
      kind: "element.transform",
      sceneId: command.sceneId,
      elementId: command.elementId,
      transform: { x, y, w: width, h: height },
    };
  }
  if (command.kind === "element.add") {
    return { kind: "element.remove", sceneId: command.sceneId, elementId: command.element.id };
  }
  if (command.kind === "element.remove") {
    const scene = docBefore.scenes.find((item) => item.id === command.sceneId);
    const index = scene === undefined ? -1 : scene.elements.findIndex((item) => item.id === command.elementId);
    const element = index < 0 ? undefined : scene?.elements[index];
    if (element === undefined || scene === undefined) return null;
    // 处置 B（T26-c1）：animation.add 落地后，逆命令升级成数组——
    // 先放回元素，再把被级联删掉的轨道一条条建回来
    const removedTracks = scene.animations.filter((track) => track.targetId === command.elementId);
    const restore: DocCommand[] = [{ kind: "element.add", sceneId: command.sceneId, element, index }];
    for (const track of removedTracks) {
      restore.push({
        kind: "animation.add",
        sceneId: command.sceneId,
        elementId: command.elementId,
        property: track.property,
        keyframes: track.keyframes,
      });
    }
    return restore;
  }

  if (command.kind === "animation.add") {
    return {
      kind: "animation.remove",
      sceneId: command.sceneId,
      elementId: command.elementId,
      property: command.property,
    };
  }
  if (command.kind === "animation.remove") {
    const scene = docBefore.scenes.find((item) => item.id === command.sceneId);
    const found = scene === undefined ? null : trackOf(scene, command.elementId, command.property);
    if (found === null) return null;
    return {
      kind: "animation.add",
      sceneId: command.sceneId,
      elementId: command.elementId,
      property: command.property,
      keyframes: found.track.keyframes,
    };
  }
  if (command.kind === "element.flags") {
    const scene = docBefore.scenes.find((item) => item.id === command.sceneId);
    const element = scene?.elements.find((item) => item.id === command.elementId);
    if (element === undefined) return null;
    // 两个标记都带回去（T49）：命令可能同时改了 locked 与 hidden，
    // 只逆 locked 会让"隐藏 + 锁定"一步撤销只回滚一半
    return {
      kind: "element.flags",
      sceneId: command.sceneId,
      elementId: command.elementId,
      locked: element.locked,
      // 键缺席等价于"没隐藏"，所以逆命令一律写 false：
      // 省略 hidden 会让逆命令只回滚 locked，隐藏状态留在原地——那是最坏的一种"半撤销"
      hidden: element.hidden ?? false,
    };
  }
  if (command.kind === "element.reorder") {
    const scene = docBefore.scenes.find((item) => item.id === command.sceneId);
    if (scene === undefined) return null;
    const fromIndex = scene.elements.findIndex((item) => item.id === command.elementId);
    if (fromIndex < 0) return null;
    return { ...command, toIndex: fromIndex };
  }
  if (command.kind === "scene.move") {
    const fromIndex = docBefore.scenes.findIndex((item) => item.id === command.sceneId);
    if (fromIndex < 0) return null;
    return { ...command, toIndex: fromIndex };
  }
  if (command.kind === "scene.rename") {
    const scene = docBefore.scenes.find((item) => item.id === command.sceneId);
    if (scene === undefined) return null;
    return { kind: "scene.rename", sceneId: command.sceneId, name: scene.name };
  }
  if (command.kind === "scene.transition") {
    const scene = docBefore.scenes.find((item) => item.id === command.sceneId);
    if (scene === undefined) return null;
    // 逆命令 = 把原值写回去；原值缺席（本来没转场）时用 null 表达"清除"，
    // 而不是再造一个 `kind: "none"` 的空对象（那会让"没设置过"与"设成无"变成两种状态）
    return { kind: "scene.transition", sceneId: command.sceneId, transition: scene.transition ?? null };
  }
  if (command.kind === "scene.trim") {
    const scene = docBefore.scenes.find((item) => item.id === command.sceneId);
    if (scene === undefined) return null;
    const from = scene.duration;
    if (command.durationMs >= from) return { ...command, durationMs: from };
    const inverse: DocCommand[] = [{ ...command, durationMs: from }];
    for (const element of scene.elements) {
      if (element.timing.start + element.timing.duration <= command.durationMs) continue;
      inverse.push({
        kind: "element.patch",
        sceneId: command.sceneId,
        elementId: element.id,
        path: "timing.duration",
        value: element.timing.duration,
      });
    }
    return inverse;
  }
  if (command.kind === "scene.duplicate") {
    return { kind: "scene.remove", sceneId: command.newSceneId };
  }
  if (command.kind === "scene.add") {
    return { kind: "scene.remove", sceneId: command.scene.id };
  }
  if (command.kind === "scene.remove") {
    const index = docBefore.scenes.findIndex((item) => item.id === command.sceneId);
    const scene = docBefore.scenes[index];
    if (index < 0 || scene === undefined) return null;
    return { kind: "scene.add", index, scene };
  }
  if (command.kind === "scene.split") {
    const index = docBefore.scenes.findIndex((item) => item.id === command.sceneId);
    const original = docBefore.scenes[index];
    if (index < 0 || original === undefined) return null;
    return [
      { kind: "scene.remove", sceneId: command.newSceneId },
      { kind: "scene.remove", sceneId: command.sceneId },
      { kind: "scene.add", index, scene: original },
    ];
  }
  if (command.kind === "keyframe.add") {
    return {
      kind: "keyframe.remove",
      sceneId: command.sceneId,
      elementId: command.elementId,
      property: command.property,
      atMs: command.atMs,
    };
  }
  if (command.kind === "keyframe.remove") {
    const scene = docBefore.scenes.find((item) => item.id === command.sceneId);
    const frame = scene?.animations
      .find((track) => track.targetId === command.elementId && track.property === command.property)
      ?.keyframes.find((item) => item.t === command.atMs);
    if (frame === undefined) return null;
    return {
      kind: "keyframe.add",
      sceneId: command.sceneId,
      elementId: command.elementId,
      property: command.property,
      atMs: frame.t,
      value: frame.value,
    };
  }
  if (command.kind === "keyframe.setEasing") {
    const scene = docBefore.scenes.find((item) => item.id === command.sceneId);
    const frame = scene?.animations
      .find((track) => track.targetId === command.elementId && track.property === command.property)
      ?.keyframes.find((item) => item.t === command.atMs);
    if (frame === undefined) return null;
    return { ...command, easing: frame.easing };
  }
  if (command.kind === "keyframe.setValue") {
    const scene = docBefore.scenes.find((item) => item.id === command.sceneId);
    const frame = scene?.animations
      .find((track) => track.targetId === command.elementId && track.property === command.property)
      ?.keyframes.find((item) => item.t === command.atMs);
    if (frame === undefined) return null;
    return { ...command, value: frame.value };
  }
  if (command.kind === "keyframe.move") {
    return { ...command, fromMs: command.toMs, toMs: command.fromMs };
  }
  return null;
};

/**
 * 改关键帧缓动（T11-b）。只换 easing；`atMs` 是轨内时刻，与 add / remove / setValue 同口径。
 * 同一缓动返回成功但文档原样（不让"点回原值"写出一条历史）。
 */
function applyKeyframeSetEasing(doc: Doc, command: KeyframeSetEasingCommand): CommandResult {
  const scene = doc.scenes.find((item) => item.id === command.sceneId);
  if (scene === undefined) return fail("NOT_FOUND", `场景不存在：${command.sceneId}`);
  const found = trackOf(scene, command.elementId, command.property);
  if (found === null) {
    return fail("NOT_FOUND", `动画轨不存在：${command.elementId}/${command.property}`);
  }
  const frameIndex = frameAt(found.track, command.atMs);
  const frame = frameIndex < 0 ? undefined : found.track.keyframes[frameIndex];
  if (frame === undefined) return fail("NOT_FOUND", `关键帧不存在：${command.atMs}ms`);
  if (frame.easing === command.easing) return { ok: true, doc };
  const keyframes = found.track.keyframes.slice();
  keyframes[frameIndex] = { ...frame, easing: command.easing };
  return acceptScene(doc, replaceTrack(scene, found.index, { ...found.track, keyframes }));
}
