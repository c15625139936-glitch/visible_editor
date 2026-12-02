/**
 * 图片渲染器（X06）。
 *
 * URL 一律经 `resolveAsset`：renderer 自己不联网、不读 storage，导出时宿主
 * 把它换成已预取的本地副本（02 第 5.4 节纪律 3，X06 默认恒等函数）。
 */
import type { CSSProperties, ReactNode } from "react";
import type { ElementSlotArgs } from "../SceneRenderer";
import { registerElementRenderer } from "./registry";

function renderImage(args: ElementSlotArgs): ReactNode {
  const { element, resolveAsset } = args;
  if (element.type !== "image") return null;

  const style: CSSProperties = {
    display: "block",
    width: "100%",
    height: "100%",
    objectFit: element.fit,
  };

  return (
    <img
      data-role="element-image"
      src={resolveAsset(element.src)}
      // schema 里 alt 可选；HTML 要求 img 必带 alt，缺省按装饰性图片给空串
      alt={element.alt ?? ""}
      draggable={false}
      style={style}
    />
  );
}

export const imageRenderer = registerElementRenderer("image", renderImage);
