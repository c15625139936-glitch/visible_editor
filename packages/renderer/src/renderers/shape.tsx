/**
 * 形状渲染器（X06 + E-06a 渐变）。
 *
 * 三种形状同一个来源：填充取 `fill` / `gradient`，描边取 `stroke`，圆角按
 * `radius · rect.width` 换算——radius 是 0–1 相对值，乘的是**已换算好的像素矩形宽**，
 * 不是画布宽，所以像素换算仍然只在 geometry.ts 发生过一次。
 *
 * 渐变换算只有一处：schema 的 `angle` 是"0 = 从左到右、顺时针"，CSS 的
 * `0deg` 是"朝上"，所以 `gradientPaint` 里统一 +90。放这里而不是 schema：
 * 文档里存的是人能讲清楚的角度，不是某个渲染引擎的实现细节。
 *
 * 线宽不做 scale 补偿：外层容器用 CSS transform 整体缩放，描边随内容等比放大，
 * 这正是导出与预览一致的期望（`args.scale` 留给"不缩放容器"的宿主用法）。
 */
import type { CSSProperties, ReactNode } from "react";
import type { ShapeElement } from "@repo/schema";
import type { ElementSlotArgs } from "../SceneRenderer";
import { registerElementRenderer } from "./registry";

/** 线元素既无 stroke 又无 fill 时的兜底色，与 schema 里文字默认色一致 */
const DEFAULT_LINE_COLOR = "#111111";
/** 无 stroke.width 时的线宽（px） */
const DEFAULT_LINE_WIDTH = 1;

/**
 * 语义角度 → CSS `linear-gradient`。
 *
 * `angle` 0 是"从左到右"、90 是"从上到下"；CSS 的 `0deg` 是"朝上"，差 90°。
 * 线性渐变方向与长度无关，只与角度有关，所以这里不需要 rect。
 */
export function gradientPaint(gradient: {
  readonly angle: number;
  readonly from: string;
  readonly to: string;
}): string {
  return `linear-gradient(${String(gradient.angle + 90)}deg, ${gradient.from}, ${gradient.to})`;
}

/** 本元素该用的渐变：只有 `fillMode === "gradient"` 且真有参数时才生效 */
export function activeGradient(element: ShapeElement) {
  if (element.fillMode !== "gradient") return undefined;
  return element.gradient;
}

function renderShape(args: ElementSlotArgs): ReactNode {
  const { element, rect } = args;
  if (element.type !== "shape") return null;

  const stroke = element.stroke;
  const gradient = activeGradient(element);

  if (element.shape === "line") {
    const thickness = stroke?.width ?? DEFAULT_LINE_WIDTH;
    if (gradient !== undefined) {
      // 直线的渐变只能自己画一条有高度的条：`border-top` 只吃纯色
      const style: CSSProperties = {
        width: "100%",
        height: `${String(thickness)}px`,
        backgroundImage: gradientPaint(gradient),
      };
      return <div data-role="element-shape-line" style={style} />;
    }
    const color = stroke?.color ?? element.fill ?? DEFAULT_LINE_COLOR;
    const style: CSSProperties = {
      width: "100%",
      height: 0,
      borderTop: `${String(thickness)}px solid ${color}`,
    };
    return <div data-role="element-shape-line" style={style} />;
  }

  const fillStyle: CSSProperties =
    gradient !== undefined
      ? { backgroundImage: gradientPaint(gradient) }
      : element.fill === undefined
        ? {}
        : { backgroundColor: element.fill };

  const style: CSSProperties = {
    width: "100%",
    height: "100%",
    ...fillStyle,
    ...(stroke === undefined
      ? {}
      : { border: `${String(stroke.width)}px solid ${stroke.color}` }),
    borderRadius: element.shape === "ellipse" ? "50%" : element.radius * rect.width,
  };

  return <div data-role={`element-shape-${element.shape}`} style={style} />;
}

export const shapeRenderer = registerElementRenderer("shape", renderShape);
