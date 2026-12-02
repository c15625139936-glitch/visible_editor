export * from "./types";
export {
  defineElementSpec,
  getElementSpec,
  listElementSpecs,
} from "./registry";
export { getFieldValue, setFieldValue } from "./field-path";
export { createElement } from "./factory";
export type { CreateElementOptions, ElementPatch } from "./factory";
// 顶层 import 触发四个元素规格的注册（02 第 5.3 节：不做惰性）；
// 任何消费方 import "@repo/element-spec" 后 listElementSpecs() 都是全的。
// 注：注册是模块副作用，本包 sideEffects:false，打包器摇树时需保证
// 对 ./elements 的引用不被丢弃（四个 *Spec 常量已对外导出，正常不会）。
export * from "./elements";
