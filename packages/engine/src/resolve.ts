/**
 * resolve：求值内核（01 第 3 节"求值为纯函数"）。
 *
 * 同一组入参必然得到同一帧——本文件所有函数不读 Date.now / Math.random，
 * 无模块级可变状态，这是导出可复现的基础（40 号规则：engine 求值纯函数）。
 *
 * T02 阶段只做"静态帧"：
 * - 动画轨（scene.animations）在这里被读出但**忽略**，不做关键帧插值；
 *   W1 的 T11/T12 只向 ResolvedElement.props 填值，不改形状。
 * - props 覆盖表恒为空对象：属性一律回落元素静态值（元素本体即真相）。
 */
import type { AnimatableProperty, Doc, Element, Scene } from "@repo/schema";
import type { Frame } from "./frame";

/**
 * 单个元素在某一时刻的求值结果。
 * element 是文档原对象（未复制，消费方不得修改）；
 * props 是动画对静态值的覆盖表，缺席的键表示"用元素自身字段值"。
 */
export interface ResolvedElement {
  element: Element;
  /** t 是否落在该元素的 appearance 区间 [timing.start, timing.start + timing.duration) 内 */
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

  const elements: ResolvedElement[] = ordered.map(({ element }) => ({
    element,
    visible:
      withinScene &&
      t >= element.timing.start &&
      t < element.timing.start + element.timing.duration,
    // T02 不做插值：scene.animations 全部忽略，覆盖表恒空（W1 T11/T12 往里填）
    props: {},
  }));

  return { localT: t, elements };
}
