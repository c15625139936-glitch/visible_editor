/**
 * 渲染器汇总（X06）：四个 renderer 文件在模块顶层完成注册，
 * import 本文件即保证注册表齐全，不做惰性注册。
 *
 * 消费方请 import "@repo/renderer" 入口而不是本目录的深路径：包根 index 会把
 * 四个 *Renderer 常量再导出一次，绑定被引用才能让打包器留下注册调用
 * （本包 sideEffects:false，纯副作用 import 有被摇掉的风险）。
 */
import { imageRenderer } from "./image";
import { shapeRenderer } from "./shape";
import { textRenderer } from "./text";
import { videoRenderer } from "./video";

export { imageRenderer, shapeRenderer, textRenderer, videoRenderer };
export {
  getElementRenderer,
  listElementRenderers,
  registerElementRenderer,
} from "./registry";
export type { ElementRendererFn, RegisteredElementRenderer } from "./registry";
