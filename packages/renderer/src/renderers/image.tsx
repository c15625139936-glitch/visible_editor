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
 *
 * T52（E-02）：框内裁剪。一旦有 `crop`，结构从单个 `<img>` 变成
 * "裁切窗 div + 放大平移的 img"——圆角/边框/滤镜挂到**外层窗口**上，
 * 这样圆角裁的是元素框（跟着元素走），而不是跟着被放大的图跑偏。
 * 没有 `crop` 时结构**与 T50 完全一致**（仍是单个 `<img>`），老文档零变化。
 */
import type { CSSProperties, ReactNode } from "react";
import type { ElementSlotArgs } from "../SceneRenderer";
import { cropToBoxStyles } from "./crop";
import { registerElementRenderer } from "./registry";

function renderImage(args: ElementSlotArgs): ReactNode {
  const { element, rect, resolveAsset } = args;
  if (element.type !== "image") return null;

  /** 元素框本身：铺满容器 + 该元素的填充方式 */
  const frame: CSSProperties = {
    display: "block",
    width: "100%",
    height: "100%",
    objectFit: element.fit,
  };

  /** 外观：有裁剪时挂外层窗口，没裁剪时挂 img（两者视觉等价，因为窗口=元素框） */
  const appearance: CSSProperties = {};

  // 圆角按短边算：长条形图片用长边算会变成"端点被吃掉一大块"
  const radius = element.radius ?? 0;
  if (radius > 0 && rect.width > 0 && rect.height > 0) {
    // 替换元素的 border-radius 会直接裁掉图本身；套窗口时靠 overflow:hidden 裁。
    // 保留 2 位小数：0.1 × 192 的浮点结果是 19.200000000000003，直接串进去
    // 会让 style 字符串带上十几位噪声，也让断言只能写成"包含前缀"。
    const px = Math.round(radius * Math.min(rect.width, rect.height) * 100) / 100;
    appearance.borderRadius = `${String(px)}px`;
  }

  const borderWidth = element.borderWidth ?? 0;
  if (borderWidth > 0) {
    appearance.border = `${String(borderWidth)}px solid ${element.borderColor ?? "#000000"}`;
    // 边框画在盒内，避免把元素撑大 2×width（元素尺寸是文档里的真值，不许被样式改写）
    appearance.boxSizing = "border-box";
  }

  const brightness = element.brightness ?? 1;
  const contrast = element.contrast ?? 1;
  const saturation = element.saturation ?? 1;
  if (brightness !== 1 || contrast !== 1 || saturation !== 1) {
    appearance.filter = `brightness(${String(brightness)}) contrast(${String(contrast)}) saturate(${String(saturation)})`;
  }

  const img = (extra: CSSProperties): ReactNode => (
    <img
      data-role="element-image"
      src={resolveAsset(element.src)}
      // schema 里 alt 可选；HTML 要求 img 必带 alt，缺省按装饰性图片给空串
      alt={element.alt ?? ""}
      draggable={false}
      style={{ ...frame, ...extra }}
    />
  );

  const crop = element.crop;
  if (crop === undefined) return img(appearance);

  const box = cropToBoxStyles(crop);
  // 窗口自带 100% 铺满；外观里的 border 用 border-box 兜住，不至于撑破元素框
  return (
    <div data-role="element-image-crop" style={{ ...box.wrapper, ...appearance }}>
      {img({ ...box.inner, objectFit: element.fit })}
    </div>
  );
}

export const imageRenderer = registerElementRenderer("image", renderImage);
