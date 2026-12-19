/**
 * 图片渲染器（X06）。
 *
 * URL 一律经 `resolveAsset`：renderer 自己不联网、不读 storage，导出时宿主
 * 把它换成已预取的本地副本（02 第 5.4 节纪律 3，X06 默认恒等函数）。
 *
 * T50（E-02）：圆角、边框、亮度/对比/饱和度。三者都走 CSS，不碰位图：
 * 用 canvas 逐像素改色会拖慢预览，而且导出与预览会走两条不同的实现；
 * 滤镜是 CSS 标准能力，`renderToCanvas` 走的也是同一个 DOM，天然一致。
 * 缺省值在**这里**兜（`?? 0` / `?? 1`）：schema 侧字段是可选的，
 * 让"没写"与"写了 0/1"在渲染上完全等价。
 */
import type { CSSProperties, ReactNode } from "react";
import type { ElementSlotArgs } from "../SceneRenderer";
import { registerElementRenderer } from "./registry";

function renderImage(args: ElementSlotArgs): ReactNode {
  const { element, rect, resolveAsset } = args;
  if (element.type !== "image") return null;

  const style: CSSProperties = {
    display: "block",
    width: "100%",
    height: "100%",
    objectFit: element.fit,
  };

  // 圆角按短边算：长条形图片用长边算会变成"端点被吃掉一大块"
  const radius = element.radius ?? 0;
  if (radius > 0 && rect.width > 0 && rect.height > 0) {
    // `<img>` 是替换元素，border-radius 会直接裁掉图本身（不需要再套一层 overflow:hidden）
    style.borderRadius = `${String(radius * Math.min(rect.width, rect.height))}px`;
  }

  const borderWidth = element.borderWidth ?? 0;
  if (borderWidth > 0) {
    style.border = `${String(borderWidth)}px solid ${element.borderColor ?? "#000000"}`;
    // 边框画在盒内，避免把元素撑大 2×width（元素尺寸是文档里的真值，不许被样式改写）
    style.boxSizing = "border-box";
  }

  const brightness = element.brightness ?? 1;
  const contrast = element.contrast ?? 1;
  const saturation = element.saturation ?? 1;
  if (brightness !== 1 || contrast !== 1 || saturation !== 1) {
    style.filter = `brightness(${String(brightness)}) contrast(${String(contrast)}) saturate(${String(saturation)})`;
  }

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
