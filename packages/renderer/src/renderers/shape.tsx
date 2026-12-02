/**
 * 形状渲染器（X06）。
 *
 * 三种形状同一个来源：填充取 `fill`，描边取 `stroke`，圆角按 `radius · rect.width`
 * 换算——radius 是 0–1 相对值，乘的是**已换算好的像素矩形宽**，不是画布宽，
 * 所以像素换算仍然只在 geometry.ts 发生过一次。
 *
 * 线宽不做 scale 补偿：外层容器用 CSS transform 整体缩放，描边随内容等比放大，
 * 这正是导出与预览一致的期望（`args.scale` 留给"不缩放容器"的宿主用法）。
 */
import type { CSSProperties, ReactNode } from "react";
import type { ElementSlotArgs } from "../SceneRenderer";
import { registerElementRenderer } from "./registry";

/** 线元素既无 stroke 又无 fill 时的兜底色，与 schema 里文字默认色一致 */
const DEFAULT_LINE_COLOR = "#111111";
/** 无 stroke.width 时的线宽（px） */
const DEFAULT_LINE_WIDTH = 1;

function renderShape(args: ElementSlotArgs): ReactNode {
  const { element, rect } = args;
  if (element.type !== "shape") return null;

  const stroke = element.stroke;

  if (element.shape === "line") {
    const color = stroke?.color ?? element.fill ?? DEFAULT_LINE_COLOR;
    const thickness = stroke?.width ?? DEFAULT_LINE_WIDTH;
    const style: CSSProperties = {
      width: "100%",
      height: 0,
      borderTop: `${thickness}px solid ${color}`,
    };
    return <div data-role="element-shape-line" style={style} />;
  }

  const style: CSSProperties = {
    width: "100%",
    height: "100%",
    ...(element.fill === undefined ? {} : { backgroundColor: element.fill }),
    ...(stroke === undefined
      ? {}
      : { border: `${stroke.width}px solid ${stroke.color}` }),
    borderRadius: element.shape === "ellipse" ? "50%" : element.radius * rect.width,
  };

  return <div data-role={`element-shape-${element.shape}`} style={style} />;
}

export const shapeRenderer = registerElementRenderer("shape", renderShape);
