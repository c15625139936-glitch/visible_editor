/**
 * 意图 → 命令（T26-c）。
 *
 * T29 抛出的是「像素世界」的语言：全局毫秒 + 吸附命中。命令是「文档世界」的语言：
 * 场景内相对毫秒、关键帧相对元素起点。这一层只做换算与判定，不碰 doc、不碰 React。
 *
 * 明确有一条**不可写**：音频条。18 条命令里没有 audio.*，硬造一条就是伪造契约，
 * 所以这里返回 ok:false 并带上原因，由调用方保持块不动。
 */
import type { AnimatableProperty, Doc } from "@repo/schema";
import type {
  DocCommand,
  EasingName,
  ElementPatchCommand,
  KeyframeMoveCommand,
  KeyframeSetEasingCommand,
} from "@repo/editor-core";
import { sceneStarts } from "./layout";
import type { BlockMoveIntent } from "./interaction";

export type IntentCommandResult =
  | { readonly ok: true; readonly commands: readonly DocCommand[] }
  | { readonly ok: false; readonly reason: string };

/**
 * 全局毫秒落在哪条场景的区间里（0 基）。负数归首条，超出总长归末条。
 * L1 重排的落点靠它换算：块中心落在谁的区间，就换到谁的位置。
 */
export function sceneIndexAtMs(doc: Doc, atMs: number): number {
  const starts = sceneStarts(doc.scenes);
  let index = 0;
  for (let i = 0; i < starts.length; i += 1) {
    const start = starts[i];
    if (start !== undefined && atMs >= start) index = i;
  }
  return index;
}

export function sceneStartOf(doc: Doc, sceneId: string): number | null {
  const index = doc.scenes.findIndex((scene) => scene.id === sceneId);
  if (index < 0) return null;
  return sceneStarts(doc.scenes)[index] ?? null;
}

/**
 * move / trim-start / trim-end 三种模式 → 命令序列。
 *
 * - element move：只改 timing.start
 * - element trim-end：只改 timing.duration
 * - element trim-start：起点与时长同时变 → **两条命令**，调用方必须合并成一次 commit，
 *   否则一次拖动会占两步历史
 * - keyframe move：关键帧 t 相对元素起点，要连减两级（场景起点 + 元素起点）
 * - 音频 / 场景块：不可写
 */
export function moveIntentToCommands(doc: Doc, intent: BlockMoveIntent): IntentCommandResult {
  const sceneStartMs = sceneStartOf(doc, intent.sceneId);
  if (sceneStartMs === null) return { ok: false, reason: `场景不存在：${intent.sceneId}` };
  const scene = doc.scenes.find((item) => item.id === intent.sceneId);
  if (scene === undefined) return { ok: false, reason: `场景不存在：${intent.sceneId}` };

  if (intent.kind === "audio") {
    return { ok: false, reason: "音频条没有对应命令（命令表无 audio.*），不可写回" };
  }
  if (intent.kind === "scene") {
    if (intent.mode === "trim-end") {
      const durationMs = Math.round(intent.durationMs);
      if (durationMs === scene.duration) return { ok: true, commands: [] };
      return { ok: true, commands: [{ kind: "scene.trim", sceneId: intent.sceneId, durationMs }] };
    }
    if (intent.mode !== "move") {
      return {
        ok: false,
        reason: "场景块只支持整体重排与右缘改时长；左缘 trim 会把场景起点前移，另立一刀",
      };
    }
    const fromIndex = doc.scenes.findIndex((item) => item.id === intent.sceneId);
    if (fromIndex < 0) return { ok: false, reason: `场景不存在：${intent.sceneId}` };
    // 落点按块中心换算，不按位移量：位移会被吸附吸成原地，换位就永远不发生
    const centerMs = Math.round(intent.startMs + intent.durationMs / 2);
    const toIndex = sceneIndexAtMs(doc, centerMs);
    if (toIndex === fromIndex) return { ok: true, commands: [] };
    return { ok: true, commands: [{ kind: "scene.move", sceneId: intent.sceneId, toIndex }] };
  }

  const localStartMs = Math.round(intent.startMs - sceneStartMs);
  const durationMs = Math.round(intent.durationMs);

  if (intent.kind === "element") {
    const elementId = intent.elementId;
    if (elementId === undefined) return { ok: false, reason: "意图缺 elementId" };
    const element = scene.elements.find((item) => item.id === elementId);
    if (element === undefined) return { ok: false, reason: `元素不存在：${elementId}` };

    const patch = (path: string, value: number): ElementPatchCommand => ({
      kind: "element.patch",
      sceneId: intent.sceneId,
      elementId,
      path,
      value,
    });

    if (intent.mode === "move") {
      if (localStartMs === element.timing.start) return { ok: true, commands: [] };
      return { ok: true, commands: [patch("timing.start", localStartMs)] };
    }
    if (intent.mode === "trim-end") {
      if (durationMs === element.timing.duration) return { ok: true, commands: [] };
      return { ok: true, commands: [patch("timing.duration", durationMs)] };
    }
    if (localStartMs === element.timing.start && durationMs === element.timing.duration) {
      return { ok: true, commands: [] };
    }
    return {
      ok: true,
      commands: [patch("timing.start", localStartMs), patch("timing.duration", durationMs)],
    };
  }

  const elementId = intent.elementId;
  const keyframeIndex = intent.keyframeIndex;
  const property = intent.property;
  if (elementId === undefined || keyframeIndex === undefined || property === undefined) {
    return { ok: false, reason: "关键帧意图缺定位信息（elementId / property / keyframeIndex）" };
  }
  const element = scene.elements.find((item) => item.id === elementId);
  if (element === undefined) return { ok: false, reason: `元素不存在：${elementId}` };
  const track = scene.animations.find(
    (item) => item.targetId === elementId && item.property === property,
  );
  const frame = track?.keyframes[keyframeIndex];
  if (track === undefined || frame === undefined) {
    return { ok: false, reason: `关键帧不存在：${elementId}/${property}#${String(keyframeIndex)}` };
  }

  const toMs = Math.round(intent.startMs - sceneStartMs - element.timing.start);
  if (toMs === frame.t) return { ok: true, commands: [] };
  const propertyKey: AnimatableProperty = track.property;
  const command: KeyframeMoveCommand = {
    kind: "keyframe.move",
    sceneId: intent.sceneId,
    elementId,
    property: propertyKey,
    fromMs: frame.t,
    toMs,
  };
  return { ok: true, commands: [command] };
}

/** 加帧目标：全局作品毫秒 + 元素定位；属性由「该元素唯一的动画轨」推出 */
/** 加帧目标：全局作品毫秒 + 元素定位；property 缺省时靠「唯一轨」推断 */
export interface KeyframeAddTarget {
  readonly sceneId: string;
  readonly elementId: string;
  readonly atMs: number;
  /** 由关键帧行给出；块级入口缺省，按「该元素唯一的动画轨」推断 */
  readonly property?: AnimatableProperty | undefined;
}

/** 删帧目标：属性显式给出，因为一个元素可能有多条轨 */
export interface KeyframeRemoveTarget {
  readonly sceneId: string;
  readonly elementId: string;
  readonly property: AnimatableProperty;
  readonly atMs: number;
}

/**
 * L4-a 加帧：时刻先夹进元素区间，再要求「该属性在此刻之前有帧值」。
 *
 * 取值口径（已确认）：**取前一帧的 value**。加帧只起锚点作用，插值曲线在该点
 * 前后本来连续，画面不变；代价是不能凭空指定新值，改值走 keyframe.setValue。
 */
/** 单条轨上的加帧判定：时刻夹进元素区间、同时刻拒绝、取前一帧 value */
function keyframeAddOnTrack(
  sceneId: string,
  elementId: string,
  timing: { readonly start: number; readonly duration: number },
  track: {
    readonly property: AnimatableProperty;
    readonly keyframes: readonly { readonly t: number; readonly value: number }[];
  },
  rawAtMs: number,
): IntentCommandResult {
  const atMs = Math.min(Math.max(rawAtMs, 0), timing.duration);
  if (track.keyframes.some((frame) => frame.t === atMs)) {
    return { ok: false, reason: `该时刻已有关键帧（${track.property}@${String(atMs)}ms）` };
  }

  let previousT = Number.NEGATIVE_INFINITY;
  let previousValue: number | null = null;
  for (const frame of track.keyframes) {
    if (frame.t < atMs && frame.t > previousT) {
      previousT = frame.t;
      previousValue = frame.value;
    }
  }
  if (previousValue === null) {
    return { ok: false, reason: `该属性在 ${String(atMs)}ms 之前没有可参照的帧值，加帧会改变画面` };
  }

  return {
    ok: true,
    commands: [
      {
        kind: "keyframe.add",
        sceneId,
        elementId,
        property: track.property,
        atMs,
        value: previousValue,
      },
    ],
  };
}

/**
 * L4-a/L4-b 加帧：先定位元素，再决定「用哪条轨」。
 *
 * - 行级入口（双击关键帧行）自带 property → 直接取该轨；
 * - 块级入口（双击元素块）没带 property → 只有唯一轨时可用，多轨必须拒绝并点名，
 *   否则会静默改错属性。判定本身与 clamping 都收进 keyframeAddOnTrack，两份入口不会漂移。
 */
export function keyframeAddCommand(doc: Doc, target: KeyframeAddTarget): IntentCommandResult {
  const sceneStartMs = sceneStartOf(doc, target.sceneId);
  if (sceneStartMs === null) return { ok: false, reason: `场景不存在：${target.sceneId}` };
  const scene = doc.scenes.find((item) => item.id === target.sceneId);
  if (scene === undefined) return { ok: false, reason: `场景不存在：${target.sceneId}` };
  const element = scene.elements.find((item) => item.id === target.elementId);
  if (element === undefined) return { ok: false, reason: `元素不存在：${target.elementId}` };

  const tracks = scene.animations.filter((item) => item.targetId === target.elementId);
  const rawAtMs = Math.round(target.atMs - sceneStartMs - element.timing.start);

  if (target.property !== undefined) {
    const picked = tracks.find((item) => item.property === target.property);
    if (picked === undefined) {
      return { ok: false, reason: `找不到动画轨：${target.elementId}/${target.property}` };
    }
    return keyframeAddOnTrack(target.sceneId, target.elementId, element.timing, picked, rawAtMs);
  }
  if (tracks.length === 0) {
    return { ok: false, reason: `元素 ${target.elementId} 还没有动画轨，加帧前需先建立轨` };
  }
  if (tracks.length > 1) {
    const names = tracks.map((item) => item.property).join(" / ");
    return {
      ok: false,
      reason: `元素 ${target.elementId} 有 ${String(tracks.length)} 条动画轨（${names}），多轨共行无法判定属性，请双击对应关键帧行`,
    };
  }
  const only = tracks[0];
  if (only === undefined) return { ok: false, reason: `元素 ${target.elementId} 的动画轨取不到` };
  return keyframeAddOnTrack(target.sceneId, target.elementId, element.timing, only, rawAtMs);
}

/**
 * L4-a 删帧：按「属性 + 时刻」精确命中；剩最后一帧时拒绝——删空会破坏动画轨，
 * 与 applyKeyframeRemove 的 VALIDATION 同口径，在映射层先拦一次以便 UI 给准话。
 */
export function keyframeRemoveCommand(
  doc: Doc,
  target: KeyframeRemoveTarget,
): IntentCommandResult {
  const sceneStartMs = sceneStartOf(doc, target.sceneId);
  if (sceneStartMs === null) return { ok: false, reason: `场景不存在：${target.sceneId}` };
  const scene = doc.scenes.find((item) => item.id === target.sceneId);
  if (scene === undefined) return { ok: false, reason: `场景不存在：${target.sceneId}` };
  const element = scene.elements.find((item) => item.id === target.elementId);
  if (element === undefined) return { ok: false, reason: `元素不存在：${target.elementId}` };

  const track = scene.animations.find(
    (item) => item.targetId === target.elementId && item.property === target.property,
  );
  if (track === undefined) {
    return { ok: false, reason: `找不到动画轨：${target.elementId}/${target.property}` };
  }

  const rawMs = Math.round(target.atMs - sceneStartMs - element.timing.start);
  const frame = track.keyframes.find((item) => item.t === rawMs);
  if (frame === undefined) {
    return { ok: false, reason: `该时刻没有关键帧（${target.property}@${String(rawMs)}ms）` };
  }
  if (track.keyframes.length <= 1) {
    return { ok: false, reason: "只剩一个关键帧，删除会破坏动画轨（至少保留 1 帧）" };
  }

  return {
    ok: true,
    commands: [
      {
        kind: "keyframe.remove",
        sceneId: target.sceneId,
        elementId: target.elementId,
        property: target.property,
        atMs: frame.t,
      },
    ],
  };
}

/** L4-c 选中的形状：与删帧目标同形（场景 / 元素 / 属性 / 作品绝对毫秒） */
export type KeyframeSelection = KeyframeRemoveTarget;

/** 改值目标：在选中形状上补一个数值 */
export interface KeyframeSetValueTarget extends KeyframeSelection {
  readonly value: number;
}

/** 把作品绝对毫秒折成轨内时刻，再按「属性 + 时刻」命中那一帧 */
function keyframeFrameOf(
  doc: Doc,
  target: KeyframeSelection,
): { readonly value: number; readonly frameT: number } | { readonly reason: string } {
  const sceneStartMs = sceneStartOf(doc, target.sceneId);
  if (sceneStartMs === null) return { reason: `场景不存在：${target.sceneId}` };
  const scene = doc.scenes.find((item) => item.id === target.sceneId);
  if (scene === undefined) return { reason: `场景不存在：${target.sceneId}` };
  const element = scene.elements.find((item) => item.id === target.elementId);
  if (element === undefined) return { reason: `元素不存在：${target.elementId}` };
  const track = scene.animations.find(
    (item) => item.targetId === target.elementId && item.property === target.property,
  );
  if (track === undefined) {
    return { reason: `找不到动画轨：${target.elementId}/${target.property}` };
  }
  const rawMs = Math.round(target.atMs - sceneStartMs - element.timing.start);
  const frame = track.keyframes.find((item) => item.t === rawMs);
  if (frame === undefined) {
    return { reason: `该时刻没有关键帧（${target.property}@${String(rawMs)}ms）` };
  }
  return { value: frame.value, frameT: frame.t };
}

/** 面板读值：命中就拿当前 value，否则 null（选中态已失效，界面据此不显示） */
export function readKeyframeValue(doc: Doc, target: KeyframeSelection): number | null {
  const hit = keyframeFrameOf(doc, target);
  return "reason" in hit ? null : hit.value;
}

/**
 * L4-c 改值：命中才发命令；与当前值相同视为无操作（不写历史）。
 * `keyframe.setValue` 的 `atMs` 与 add/remove 一致，都是**相对元素起点**的轨内时刻。
 */
export function keyframeSetValueCommand(
  doc: Doc,
  target: KeyframeSetValueTarget,
): IntentCommandResult {
  if (!Number.isFinite(target.value)) {
    return { ok: false, reason: "关键帧 value 必须是有限数字" };
  }
  const hit = keyframeFrameOf(doc, target);
  if ("reason" in hit) return { ok: false, reason: hit.reason };
  if (hit.value === target.value) return { ok: true, commands: [] };
  return {
    ok: true,
    commands: [
      {
        kind: "keyframe.setValue",
        sceneId: target.sceneId,
        elementId: target.elementId,
        property: target.property,
        atMs: hit.frameT,
        value: target.value,
      },
    ],
  };
}

/** 改缓动目标：在选中形状上补一个缓动名 */
export interface KeyframeSetEasingTarget extends KeyframeSelection {
  readonly easing: EasingName;
}

/** 面板读缓动：命中就拿当前 easing，否则 null（选中态失效时整块收起） */
export function readKeyframeEasing(doc: Doc, target: KeyframeSelection): EasingName | null {
  const hit = keyframeFrameOf(doc, target);
  if ("reason" in hit) return null;
  const scene = doc.scenes.find((item) => item.id === target.sceneId);
  const track = scene?.animations.find(
    (item) => item.targetId === target.elementId && item.property === target.property,
  );
  return track?.keyframes.find((item) => item.t === hit.frameT)?.easing ?? null;
}

/**
 * T11-b 改缓动：命中才发命令；与当前缓和动相同视为无操作（不写历史）。
 * `atMs` 一律由 `keyframeFrameOf` 折成轨内时刻——场景起点与元素起点各减一次，
 * 别再自己算一遍（47 §5-5 的连减两级就在这里出过两次事故）。
 */
export function keyframeSetEasingCommand(
  doc: Doc,
  target: KeyframeSetEasingTarget,
): IntentCommandResult {
  const hit = keyframeFrameOf(doc, target);
  if ("reason" in hit) return { ok: false, reason: hit.reason };
  const scene = doc.scenes.find((item) => item.id === target.sceneId);
  const track = scene?.animations.find(
    (item) => item.targetId === target.elementId && item.property === target.property,
  );
  const frame = track?.keyframes.find((item) => item.t === hit.frameT);
  if (frame === undefined) {
    return { ok: false, reason: `关键帧不存在：${target.property}@${String(hit.frameT)}ms` };
  }
  if (frame.easing === target.easing) return { ok: true, commands: [] };
  const command: KeyframeSetEasingCommand = {
    kind: "keyframe.setEasing",
    sceneId: target.sceneId,
    elementId: target.elementId,
    property: target.property,
    atMs: hit.frameT,
    easing: target.easing,
  };
  return { ok: true, commands: [command] };
}
