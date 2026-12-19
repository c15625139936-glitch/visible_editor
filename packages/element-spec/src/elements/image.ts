/**
 * 图片元素规格（02 第 6 节：image / video 与 text 同构，字段取自 schema 实际定义）。
 */
import type { ImageElement } from "@repo/schema";
import { defineElementSpec } from "../registry";
import type { FieldSpec } from "../types";

/** image 的合法字段路径：顶层键 + transform / timing 的两层点分路径 */
export type ImageFieldKey =
  | keyof ImageElement
  | `transform.${keyof ImageElement["transform"]}`
  | `timing.${keyof ImageElement["timing"]}`
  | `crop.${keyof NonNullable<ImageElement["crop"]>}`;

/** 裁剪窗口的四个数字只在"真的裁过"之后才出现——没有 crop 就点不动控件 */
const cropWhen = (el: { type: string; crop?: unknown }): boolean =>
  el.type === "image" && el.crop !== undefined;

const fields = [
  { key: "transform.x", label: "水平位置", control: "slider", group: "layout", unit: "%", animatable: "x", constraints: { min: 0, max: 1, step: 0.001 } },
  { key: "transform.y", label: "垂直位置", control: "slider", group: "layout", unit: "%", animatable: "y", constraints: { min: 0, max: 1, step: 0.001 } },
  { key: "transform.width", label: "宽度", control: "number", group: "layout", animatable: "width", constraints: { min: 0.001, max: 1, step: 0.001 } },
  { key: "transform.height", label: "高度", control: "number", group: "layout", animatable: "height", constraints: { min: 0.001, max: 1, step: 0.001 } },
  { key: "transform.rotation", label: "旋转", control: "number", group: "layout", unit: "deg", animatable: "rotation", constraints: { min: -360, max: 360 } },
  { key: "opacity", label: "不透明度", control: "slider", group: "appearance", animatable: "opacity", constraints: { min: 0, max: 1, step: 0.01 } },
  {
    key: "src", label: "图片地址", control: "asset", group: "media", required: true,
    asset: { kind: "image", accept: ["image/png", "image/jpeg", "image/webp", "image/gif"] },
  },
  {
    key: "fit", label: "裁切方式", control: "select", group: "media",
    constraints: { options: [{ label: "覆盖", value: "cover" }, { label: "包含", value: "contain" }, { label: "拉伸", value: "fill" }] },
  },
  { key: "alt", label: "替代文本", control: "textarea", group: "media", hint: "图片无法显示时的占位文字", constraints: { maxLength: 300 } },
  { key: "radius", label: "圆角", control: "number", group: "appearance", hint: "相对短边的比例，0.5 即胶囊/正圆", constraints: { min: 0, max: 0.5, step: 0.01 } },
  { key: "borderWidth", label: "边框宽度", control: "number", group: "appearance", unit: "px", constraints: { min: 0, max: 50, step: 1 } },
  { key: "borderColor", label: "边框颜色", control: "color", group: "appearance" },
  { key: "brightness", label: "亮度", control: "number", group: "appearance", hint: "1 为原样", constraints: { min: 0, max: 2, step: 0.05 } },
  { key: "contrast", label: "对比度", control: "number", group: "appearance", hint: "1 为原样", constraints: { min: 0, max: 2, step: 0.05 } },
  { key: "saturation", label: "饱和度", control: "number", group: "appearance", hint: "1 为原样", constraints: { min: 0, max: 2, step: 0.05 } },
  {
    key: "crop.x", label: "裁剪 左", control: "number", group: "appearance",
    hint: "原图归一化坐标（0–1），一般不用手改", constraints: { min: 0, max: 1, step: 0.01 },
    when: cropWhen,
  },
  {
    key: "crop.y", label: "裁剪 上", control: "number", group: "appearance",
    constraints: { min: 0, max: 1, step: 0.01 }, when: cropWhen,
  },
  {
    key: "crop.width", label: "裁剪 宽", control: "number", group: "appearance",
    constraints: { min: 0.02, max: 1, step: 0.01 }, when: cropWhen,
  },
  {
    key: "crop.height", label: "裁剪 高", control: "number", group: "appearance",
    constraints: { min: 0.02, max: 1, step: 0.01 }, when: cropWhen,
  },
  { key: "locked", label: "锁定", control: "switch", group: "behavior" },
  { key: "hidden", label: "隐藏", control: "switch", group: "behavior" },
] satisfies readonly (FieldSpec & { key: ImageFieldKey })[];

export const imageSpec = defineElementSpec<ImageElement>({
  type: "image",
  label: "图片",
  defaultSize: { width: 0.5, height: 0.5 },
  capabilities: {
    resizable: true,
    rotatable: false,
    textEditable: false,
    timingEditable: true,
    nestable: false,
    aspectLock: true,
    croppable: true,
  },
  fields,
  createDefault: () => ({
    type: "image",
    name: "图片",
    src: "https://placeholder.example/image.png",
    fit: "cover",
    transform: { x: 0.25, y: 0.25, width: 0.5, height: 0.5, rotation: 0 },
    opacity: 1,
    zIndex: 0,
    locked: false,
    hidden: false,
    timing: { start: 0, duration: 3000 },
  }),
});
