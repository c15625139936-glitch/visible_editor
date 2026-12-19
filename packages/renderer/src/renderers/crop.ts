/**
 * 框内裁剪的样式换算（T52，PRD E-02「框内裁剪」）。
 *
 * 输入是**原图归一化坐标**里的可见矩形，输出两段 CSS：
 * 外层裁切窗（`overflow:hidden`）+ 内层 `<img>`（放大并平移，让源矩形正好铺满窗口）。
 *
 * 为什么不存"缩放倍数 + 位移"：那两个量依赖元素框的像素尺寸，换个画布比例就失效；
 * 源矩形与框尺寸无关，同一份 crop 贴到任何框里都对。
 *
 * 为什么不引用原图naturalWidth：渲染器在 SSR / 导出 / 播放页都要用，拿不到也不该
 * 去探测（`renderToCanvas` 是离屏同步路径）。纯百分比运算可以不依赖原图尺寸。
 *
 * 一个口径要说清：内层 `<img>` 的盒子被放大成 100/crop.width × 100/crop.height %，
 * 它自己的 `object-fit`（元素上的 `fit`，默认 cover）继续在**这个放大的盒子**里生效。
 * 所以当"裁剪窗口的长宽比"与"元素框的长宽比"不一致时，`cover` 会再多裁一点、`contain`
 * 会留一条边——两种都不会把图拉变形。要严格铺满请让裁剪窗口与框同比例。
 */
import type { CSSProperties } from "react";
import type { CropRect } from "@repo/schema";

/** 百分比保留 4 位小数：足够精确，又能让单测直接比对字符串 */
export function percent(value: number): string {
  const rounded = Math.round(value * 1e4) / 1e4;
  return `${String(rounded)}%`;
}

export interface CropBoxStyles {
  /** 裁切窗：铺满元素框、按元素框裁切内容 */
  readonly wrapper: CSSProperties;
  /** 内层图：被放大并平移到"源矩形正好落在窗口里" */
  readonly inner: CSSProperties;
}

export function cropToBoxStyles(crop: CropRect): CropBoxStyles {
  return {
    wrapper: {
      position: "relative",
      width: "100%",
      height: "100%",
      overflow: "hidden",
    },
    inner: {
      position: "absolute",
      // 放大后左侧要退掉 x·(100/w)：x 是源坐标，除以窗口宽才换算成"窗口内的比例"
      left: percent((-crop.x / crop.width) * 100),
      top: percent((-crop.y / crop.height) * 100),
      width: percent(100 / crop.width),
      height: percent(100 / crop.height),
      maxWidth: "none",
      maxHeight: "none",
    },
  };
}
