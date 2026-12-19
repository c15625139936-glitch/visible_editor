/**
 * 形状元素规格（02 第 6 节：shape 的 when 条件显示是这套契约的代表性用例）。
 *
 * when 只控制显示，不清数据：rect 改 ellipse 后 radius 值仍留在数据里，
 * 切形状时的数据清理是 editor-core 命令的职责（X08/T15），不在 spec 侧写。
 */
import type { ShapeElement } from "@repo/schema";
import { defineElementSpec } from "../registry";
import type { FieldSpec } from "../types";

/** shape 的合法字段路径：顶层键 + transform / timing / stroke 的两层点分路径 */
export type ShapeFieldKey =
  | keyof ShapeElement
  | `transform.${keyof ShapeElement["transform"]}`
  | `timing.${keyof ShapeElement["timing"]}`
  | `stroke.${keyof NonNullable<ShapeElement["stroke"]>}`;

const fields = [
  { key: "transform.x", label: "水平位置", control: "slider", group: "layout", unit: "%", animatable: "x", constraints: { min: 0, max: 1, step: 0.001 } },
  { key: "transform.y", label: "垂直位置", control: "slider", group: "layout", unit: "%", animatable: "y", constraints: { min: 0, max: 1, step: 0.001 } },
  { key: "transform.width", label: "宽度", control: "number", group: "layout", animatable: "width", constraints: { min: 0.001, max: 1, step: 0.001 } },
  { key: "transform.height", label: "高度", control: "number", group: "layout", animatable: "height", constraints: { min: 0.001, max: 1, step: 0.001 } },
  { key: "transform.rotation", label: "旋转", control: "number", group: "layout", unit: "deg", animatable: "rotation", constraints: { min: -360, max: 360 } },
  { key: "opacity", label: "不透明度", control: "slider", group: "appearance", animatable: "opacity", constraints: { min: 0, max: 1, step: 0.01 } },
  {
    key: "shape", label: "形状", control: "select", group: "content", required: true,
    constraints: { options: [{ label: "矩形", value: "rect" }, { label: "椭圆", value: "ellipse" }, { label: "直线", value: "line" }] },
  },
  {
    key: "radius", label: "圆角", control: "slider", group: "appearance",
    constraints: { min: 0, max: 1, step: 0.01 },
    // 椭圆与直线没有圆角
    when: (el) => el.type === "shape" && el.shape === "rect",
  },
  { key: "fill", label: "填充", control: "color", group: "appearance" },
  {
    key: "stroke.color", label: "描边颜色", control: "color", group: "appearance",
    when: (el) => el.type === "shape" && el.stroke !== undefined,
  },
  {
    key: "stroke.width", label: "描边宽度", control: "number", group: "appearance", unit: "px",
    constraints: { min: 0, max: 50, step: 1 },
    when: (el) => el.type === "shape" && el.stroke !== undefined,
  },
  { key: "locked", label: "锁定", control: "switch", group: "behavior" },
  { key: "hidden", label: "隐藏", control: "switch", group: "behavior" },
] satisfies readonly (FieldSpec & { key: ShapeFieldKey })[];

export const shapeSpec = defineElementSpec<ShapeElement>({
  type: "shape",
  label: "形状",
  defaultSize: { width: 0.3, height: 0.3 },
  capabilities: {
    resizable: true,
    rotatable: true,
    textEditable: false,
    timingEditable: true,
    nestable: false,
  },
  fields,
  createDefault: () => ({
    type: "shape",
    name: "形状",
    shape: "rect",
    fill: "#111111",
    radius: 0,
    transform: { x: 0.35, y: 0.35, width: 0.3, height: 0.3, rotation: 0 },
    opacity: 1,
    zIndex: 0,
    locked: false,
    hidden: false,
    timing: { start: 0, duration: 3000 },
  }),
});
