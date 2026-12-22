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
  | `stroke.${keyof NonNullable<ShapeElement["stroke"]>}`
  | `gradient.${keyof NonNullable<ShapeElement["gradient"]>}`;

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
  {
    key: "fillMode", label: "填充方式", control: "select", group: "appearance",
    constraints: { options: [{ label: "纯色", value: "solid" }, { label: "渐变", value: "gradient" }] },
  },
  {
    key: "fill", label: "填充色", control: "color", group: "appearance",
    // 渐变模式下 fill 只是"切回纯色时要用的颜色"，不显示会让面板看着像丢了一个字段
    when: (el) => el.type === "shape" && el.fillMode !== "gradient",
  },
  {
    // 目前只有线性一种，仍然做成下拉：将来加径向时这里是唯一入口，
    // 而且 G1 要求 schema 的每个叶子都有字段行，枚举值也必须显式登记
    key: "gradient.type", label: "渐变类型", control: "select", group: "appearance",
    constraints: { options: [{ label: "线性", value: "linear" }] },
    when: (el) => el.type === "shape" && el.fillMode === "gradient",
  },
  {
    key: "gradient.from", label: "渐变起点色", control: "color", group: "appearance",
    when: (el) => el.type === "shape" && el.fillMode === "gradient",
  },
  {
    key: "gradient.to", label: "渐变终点色", control: "color", group: "appearance",
    when: (el) => el.type === "shape" && el.fillMode === "gradient",
  },
  {
    key: "gradient.angle", label: "渐变角度", control: "slider", group: "appearance", unit: "deg",
    // 0 = 从左到右、90 = 从上到下；滑块而不是输入框，方向是"看着调"最快的东西
    constraints: { min: 0, max: 359, step: 1 },
    when: (el) => el.type === "shape" && el.fillMode === "gradient",
  },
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
    fillMode: "solid",
    fill: "#111111",
    // 渐变默认两色同色：切到"渐变"那一刻画面不变，用户再动颜色——避免一开开关整块作品跳色
    gradient: { type: "linear", angle: 0, from: "#111111", to: "#111111" },
    radius: 0,
    transform: { x: 0.35, y: 0.35, width: 0.3, height: 0.3, rotation: 0 },
    opacity: 1,
    zIndex: 0,
    locked: false,
    hidden: false,
    timing: { start: 0, duration: 3000 },
  }),
});
