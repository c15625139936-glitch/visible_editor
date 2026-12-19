/**
 * resolve：求值内核（01 第 3 节"求值为纯函数"）。
 *
 * 同一组入参必然得到同一帧——本文件所有函数不读 Date.now / Math.random，
 * 无模块级可变状态，这是导出可复现的基础（40 号规则：engine 求值纯函数）。
 *
 * T02 静态帧 + T11 关键帧插值：
 * - scene.animations 按 (targetId, property) 命中元素并填充 ResolvedElement.props；
 *   T11 用五种缓动做分段插值，ResolvedElement / SceneSnapshot 形状未变。
 * - props 覆盖表恒为空对象：属性一律回落元素静态值（元素本体即真相）。
 */
import type { AnimatableProperty, AnimationTrack, Doc, Element, Scene } from "@repo/schema";
import { ease } from "./easing";
import type { Frame } from "./frame";

/**
 * 单个元素在某一时刻的求值结果。
 * element 是文档原对象（未复制，消费方不得修改）；
 * props 是动画对静态值的覆盖表，缺席的键表示"用元素自身字段值"。
 */
export interface ResolvedElement {
  element: Element;
  /**
   * 此刻该不该画出来。
   *
   * 两个条件都成立才为 true（T49 起合并）：t 落在 appearance 区间
   * `[timing.start, timing.start + timing.duration)` 内，并且元素没有被作者隐藏。
   * 合成一个布尔是因为**所有消费点要的都是"画不画"**：编辑画布、翻页演示、
   * 连续播放、导出视频同一套判断。想区分两种原因时读 `element.hidden` 与
   * `element.timing`——信息没丢，只是不再各处分叉。
   */
  visible: boolean;
  /** 动画属性覆盖表；T02 恒为 {}，形状自本版本冻结（CHG-007 同源枚举） */
  props: Partial<Record<AnimatableProperty, number>>;
}

/** resolveScene 的返回：场景在 localT 时刻的完整画面状态。 */
export interface SceneSnapshot {
  /** 求值所用的场景内毫秒（原样回带，方便宿主断言） */
  localT: number;
  /** 场景内全部元素（含不可见的），按 zIndex 稳定升序，相同 z 保持文档顺序 */
  elements: readonly ResolvedElement[];
}

/**
 * 三层换算的第一层：全局毫秒 → 命中场景 + 场景内毫秒（01 第 3 节）。
 * 场景按 Doc.scenes 顺序首尾相接，偏移量由 duration 累加得出，调用方不做减法。
 * t 越界（负数或到达/超过作品总长）返回 null，不抛错。
 */
export function locateFrame(doc: Doc, t: number): Frame | null {
  if (!Number.isInteger(t) || t < 0) return null;

  let remaining = t;
  for (let sceneIndex = 0; sceneIndex < doc.scenes.length; sceneIndex += 1) {
    const scene = doc.scenes[sceneIndex];
    if (scene === undefined) continue;
    if (remaining < scene.duration) {
      return {
        t,
        sceneIndex,
        localT: remaining,
        progress: remaining / scene.duration,
      };
    }
    remaining -= scene.duration;
  }
  return null;
}

/**
 * 求值场景在 localT 时刻的元素状态。
 *
 * 入参 t 是**场景内毫秒**（对应 02 第 5.5 节 SceneRenderer 的 time 契约）；
 * 全局毫秒请先用 locateFrame 换算——单层 Scene 不携带自己在 Doc 中的偏移，
 * 无法在函数内部完成 L1 换算，详见执行报告"与文档的冲突点"。
 *
 * t 落在 [0, scene.duration) 之外时不抛错：所有元素 visible=false，
 * 数组仍然返回（顺序、长度不变），宿主可据此渲染空场景而非中断。
 */
export function resolveScene(scene: Scene, t: number): SceneSnapshot {
  const withinScene = Number.isInteger(t) && t >= 0 && t < scene.duration;

  // 显式记录文档下标做同 zIndex 的次级键，不依赖引擎的 sort 稳定性
  const ordered = scene.elements
    .map((element, docIndex) => ({ element, docIndex }))
    .sort((a, b) => a.element.zIndex - b.element.zIndex || a.docIndex - b.docIndex);

  const elements: ResolvedElement[] = ordered.map(({ element }) => {
    const visible =
      withinScene &&
      !element.hidden &&
      t >= element.timing.start &&
      t < element.timing.start + element.timing.duration;
    return {
      element,
      visible,
      // 不可见元素给空表：区间外采样会把动画夹在端点上，渲染那一刻会闪一下末值
      props: visible ? sampleTracks(scene, element, t) : {},
    };
  });

  return { localT: t, elements };
}

/**
 * 采样一条关键帧轨在元素内时刻 localT 的值（T11）。
 *
 * 分段规则：落点在两帧之间时，用**左端帧**的 easing 把归一化进度 u 变换后线性插值；
 * 落点在首帧之前 / 末帧之后夹平到端点值，不外插。
 */
export function sampleKeyframes(
  keyframes: AnimationTrack["keyframes"],
  localT: number,
): number | null {
  const first = keyframes[0];
  const last = keyframes[keyframes.length - 1];
  if (first === undefined || last === undefined) return null;
  if (localT <= first.t) return first.value;
  if (localT >= last.t) return last.value;
  for (let i = 0; i < keyframes.length - 1; i += 1) {
    const from = keyframes[i];
    const to = keyframes[i + 1];
    if (from === undefined || to === undefined) continue;
    if (localT < to.t) {
      const span = to.t - from.t;
      const u = span <= 0 ? 1 : (localT - from.t) / span;
      return from.value + (to.value - from.value) * ease(from.easing, u);
    }
  }
  return last.value;
}

/** 元素在当前时刻的全部动画轨覆盖表；可见性由调用方判断，这里不重复 */
function sampleTracks(
  scene: Scene,
  element: Element,
  t: number,
): Partial<Record<AnimatableProperty, number>> {
  const localT = t - element.timing.start;
  const props: Partial<Record<AnimatableProperty, number>> = {};
  for (const track of scene.animations) {
    if (track.targetId !== element.id) continue;
    const value = sampleKeyframes(track.keyframes, localT);
    if (value === null || !Number.isFinite(value)) continue;
    props[track.property] = value;
  }
  return props;
}
