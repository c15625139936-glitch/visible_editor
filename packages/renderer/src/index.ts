/**
 * @repo/renderer 对外入口（具名导出，内部工具不外漏）。
 *
 * 依赖边界（见 docs/技术方案/01 第 6 节、02 第 4 节 C3/C4）：
 * 允许 @repo/schema、@repo/element-spec、react（peer）；
 * 禁止 engine 的 Clock / resolveScene、editor-core / editor-ui / ui / data / apps / 直接 fetch。
 *
 * X06 在这里追加元素渲染器注册表，X07 追加 renderToCanvas 与只读宿主。
 */
export { toPixelRect } from "./geometry";
export type { PixelRect } from "./geometry";
export { SceneRenderer } from "./SceneRenderer";
export type {
  ElementSlotArgs,
  RenderedElement,
  RenderSnapshot,
  SceneRendererProps,
} from "./SceneRenderer";
