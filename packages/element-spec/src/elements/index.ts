/**
 * 汇总入口（02 第 5.3 节）：注册在每个 spec 文件的模块顶层执行，
 * import 本文件即完成全部注册。不做惰性注册——惰性会让"插入菜单少一项"
 * 取决于谁先被 import，极难排查。
 */
import { imageSpec } from "./image";
import { shapeSpec } from "./shape";
import { textSpec } from "./text";
import { videoSpec } from "./video";

export { imageSpec, shapeSpec, textSpec, videoSpec };
