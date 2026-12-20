/**
 * 视频元素规格（与 image 同构，媒体字段按 schema 实际定义补齐）。
 */
import type { VideoElement } from "@repo/schema";
import { defineElementSpec } from "../registry";
import type { FieldSpec } from "../types";

/** video 的合法字段路径：顶层键 + transform / timing 的两层点分路径 */
export type VideoFieldKey =
  | keyof VideoElement
  | `transform.${keyof VideoElement["transform"]}`
  | `timing.${keyof VideoElement["timing"]}`;

const fields = [
  { key: "transform.x", label: "水平位置", control: "slider", group: "layout", unit: "%", animatable: "x", constraints: { min: 0, max: 1, step: 0.001 } },
  { key: "transform.y", label: "垂直位置", control: "slider", group: "layout", unit: "%", animatable: "y", constraints: { min: 0, max: 1, step: 0.001 } },
  { key: "transform.width", label: "宽度", control: "number", group: "layout", animatable: "width", constraints: { min: 0.001, max: 1, step: 0.001 } },
  { key: "transform.height", label: "高度", control: "number", group: "layout", animatable: "height", constraints: { min: 0.001, max: 1, step: 0.001 } },
  { key: "transform.rotation", label: "旋转", control: "number", group: "layout", unit: "deg", animatable: "rotation", constraints: { min: -360, max: 360 } },
  { key: "opacity", label: "不透明度", control: "slider", group: "appearance", animatable: "opacity", constraints: { min: 0, max: 1, step: 0.01 } },
  {
    key: "src", label: "视频地址", control: "asset", group: "media", required: true,
    asset: { kind: "video", accept: ["video/mp4", "video/webm"] },
  },
  {
    key: "poster", label: "封面图", control: "asset", group: "media",
    hint: "播放前显示的静态图",
    asset: { kind: "image", accept: ["image/png", "image/jpeg", "image/webp"] },
  },
  {
    key: "fit", label: "裁切方式", control: "select", group: "media",
    constraints: { options: [{ label: "覆盖", value: "cover" }, { label: "包含", value: "contain" }, { label: "拉伸", value: "fill" }] },
  },
  { key: "volume", label: "音量", control: "slider", group: "media", constraints: { min: 0, max: 1, step: 0.01 } },
  /**
   * E-04 三项。三个控件的分组都在 media，"速率"排在最前：它决定另外两个的意义——
   * 素材走多快。`mediaIn/mediaOut` 用 number 而不是 slider：素材毫秒是精确值，
   * 拖滑块到不了"第 3.2 秒"这种作者真正想要的点。
   */
  { key: "rate", label: "播放速率", control: "slider", group: "media", unit: "×", constraints: { min: 0.5, max: 2, step: 0.05 } },
  { key: "mediaIn", label: "素材起点", control: "number", group: "media", unit: "ms", constraints: { min: 0, max: 600000, step: 10 } },
  { key: "mediaOut", label: "素材终点", control: "number", group: "media", unit: "ms", constraints: { min: 0, max: 600000, step: 10 } },
  { key: "muted", label: "静音", control: "switch", group: "behavior" },
  { key: "loop", label: "循环", control: "switch", group: "behavior" },
  { key: "locked", label: "锁定", control: "switch", group: "behavior" },
  { key: "hidden", label: "隐藏", control: "switch", group: "behavior" },
] satisfies readonly (FieldSpec & { key: VideoFieldKey })[];

export const videoSpec = defineElementSpec<VideoElement>({
  type: "video",
  label: "视频",
  defaultSize: { width: 0.6, height: 0.6 },
  capabilities: {
    resizable: true,
    rotatable: false,
    textEditable: false,
    timingEditable: true,
    nestable: false,
  },
  fields,
  createDefault: () => ({
    type: "video",
    name: "视频",
    src: "https://placeholder.example/video.mp4",
    fit: "cover",
    muted: true,
    loop: false,
    volume: 1,
    transform: { x: 0.2, y: 0.2, width: 0.6, height: 0.6, rotation: 0 },
    opacity: 1,
    zIndex: 0,
    locked: false,
    hidden: false,
    timing: { start: 0, duration: 3000 },
  }),
});
