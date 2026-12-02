/**
 * 元素渲染器注册表（X06）。与 element-spec 的规格注册表同构：
 * - 同 type 重复注册直接抛错（两份实现同时在场必然是打包配置错了）；
 * - 未知 type 返回 undefined，由 SceneRenderer 走灰块兜底，不抛错中断整帧。
 *
 * 注册在四个 renderer 文件的模块顶层执行，import ./renderers 即完成注册，
 * 不做惰性注册（02 第 5.3 节同一条理由：惰性会让"某类元素没样式"取决于谁先被 import）。
 */
import type { ReactNode } from "react";
import type { ElementSlotArgs } from "../SceneRenderer";

/** 元素渲染器：拿已换算好的矩形与覆盖表，只产出容器内容 */
export type ElementRendererFn = (args: ElementSlotArgs) => ReactNode;

/** 注册表条目，供调试与一致性门禁列出 */
export interface RegisteredElementRenderer {
  type: string;
  render: ElementRendererFn;
}

const renderers = new Map<string, ElementRendererFn>();

/** 登记一个元素渲染器。同一 type 重复登记抛错。 */
export function registerElementRenderer(
  type: string,
  render: ElementRendererFn,
): ElementRendererFn {
  if (renderers.has(type)) {
    throw new Error(`元素渲染器重复注册：${type}`);
  }
  renderers.set(type, render);
  return render;
}

/** 取渲染器；未注册返回 undefined，调用方负责兜底。 */
export function getElementRenderer(type: string): ElementRendererFn | undefined {
  return renderers.get(type);
}

/**
 * 列出全部渲染器，按 type 字典序。
 * 用裸比较而不是 localeCompare：type 是 ASCII 标识，排序结果要跨环境稳定，
 * 供一致性门禁（X09）与测试直接断言。
 */
export function listElementRenderers(): readonly RegisteredElementRenderer[] {
  return [...renderers.entries()]
    .map(([type, render]) => ({ type, render }))
    .sort((a, b) => (a.type < b.type ? -1 : a.type > b.type ? 1 : 0));
}
