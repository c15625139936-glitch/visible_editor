/**
 * 文字元素规格（02 第 6 节草案逐字落地）。
 *
 * key 合法性由 TextFieldKey + satisfies 在编译期把关：造一个不存在的键
 * （如 style.fontWeights）tsc 直接报错，不必等 X09 门禁。
 */
import type { TextElement } from "@repo/schema";
import { defineElementSpec } from "../registry";
import type { FieldSpec } from "../types";

/** text 的合法字段路径：顶层键 + transform / style / timing 的两层点分路径 */
export type TextFieldKey =
  | keyof TextElement
  | `transform.${keyof TextElement["transform"]}`
  | `style.${keyof TextElement["style"]}`
  | `timing.${keyof TextElement["timing"]}`;

const fields = [
  { key: "transform.x", label: "水平位置", control: "slider", group: "layout", unit: "%", animatable: "x", constraints: { min: 0, max: 1, step: 0.001 } },
  { key: "transform.y", label: "垂直位置", control: "slider", group: "layout", unit: "%", animatable: "y", constraints: { min: 0, max: 1, step: 0.001 } },
  { key: "transform.width", label: "宽度", control: "number", group: "layout", animatable: "width", constraints: { min: 0.001, max: 1, step: 0.001 } },
  { key: "transform.height", label: "高度", control: "number", group: "layout", animatable: "height", constraints: { min: 0.001, max: 1, step: 0.001 } },
  { key: "transform.rotation", label: "旋转", control: "number", group: "layout", unit: "deg", animatable: "rotation", constraints: { min: -360, max: 360 } },
  { key: "opacity", label: "不透明度", control: "slider", group: "appearance", animatable: "opacity", constraints: { min: 0, max: 1, step: 0.01 } },
  { key: "text", label: "文字内容", control: "textarea", group: "content", constraints: { maxLength: 5000 }, required: true },
  { key: "style.fontSize", label: "字号", control: "number", group: "appearance", unit: "px", constraints: { min: 8, max: 512, step: 1 }, required: true },
  { key: "style.fontFamily", label: "字族", control: "text", group: "appearance", required: true },
  {
    key: "style.fontWeight", label: "字重", control: "select", group: "appearance",
    constraints: { options: [{ label: "常规", value: 400 }, { label: "中等", value: 500 }, { label: "半粗", value: 600 }, { label: "粗体", value: 700 }] },
  },
  { key: "style.color", label: "文字颜色", control: "color", group: "appearance" },
  {
    key: "style.align", label: "对齐", control: "select", group: "appearance",
    constraints: { options: [{ label: "左", value: "left" }, { label: "中", value: "center" }, { label: "右", value: "right" }] },
  },
  { key: "style.lineHeight", label: "行高", control: "number", group: "appearance", unit: "×", constraints: { min: 0.8, max: 3, step: 0.1 } },
  { key: "style.letterSpacing", label: "字距", control: "number", group: "appearance", unit: "px", constraints: { min: -5, max: 20, step: 0.1 } },
  { key: "style.underline", label: "下划线", control: "switch", group: "appearance" },
  {
    key: "style.autoHeight", label: "随内容撑高", control: "switch", group: "appearance",
    hint: "文字超出框高时向下继续排、不被裁掉；选中框仍按原高度显示",
  },
  { key: "locked", label: "锁定", control: "switch", group: "behavior" },
  { key: "hidden", label: "隐藏", control: "switch", group: "behavior" },
] satisfies readonly (FieldSpec & { key: TextFieldKey })[];

export const textSpec = defineElementSpec<TextElement>({
  type: "text",
  label: "文字",
  defaultSize: { width: 0.4, height: 0.12 },
  capabilities: {
    resizable: true,
    rotatable: true,
    textEditable: true,
    timingEditable: true,
    nestable: false,
  },
  fields,
  createDefault: () => ({
    type: "text",
    name: "文字",
    text: "双击编辑文字",
    transform: { x: 0.2, y: 0.4, width: 0.4, height: 0.12, rotation: 0 },
    opacity: 1,
    zIndex: 0,
    locked: false,
    hidden: false,
    timing: { start: 0, duration: 3000 },
    style: {
      fontSize: 48,
      fontFamily: "system-ui",
      fontWeight: 400,
      color: "#111111",
      align: "left",
      lineHeight: 1.4,
      letterSpacing: 0,
    },
  }),
});
