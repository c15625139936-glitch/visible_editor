/**
 * 画布视口（T18）。
 *
 * 受控组件：`scale` / `offset` 全部由宿主持有，本组件不改它们、也不监听任何输入设备。
 * 滚轮、指针拖拽、空格平移、双指缩放都属 T19 与 T30，本文件一律不做。
 * 宿主想要"以指针为锚点缩放"，自己调 `zoomAt` 再回写状态。
 *
 * 两层结构：
 * - 外框：只负责裁剪（`overflow: hidden`）与留白配色，尺寸随宿主（100% / 100%）；
 * - 内层：画布实际大小（canvas px），靠 `translate · scale` 摆位，
 *   `transform-origin: 0 0` 才能配合 `screen = canvas · scale + offset` 这套算式。
 *
 * 缩放只走 transform，**不用 width / height 承载**：
 * 改宽高会重排内部每个元素（文字重排、图片重采样），10%–400% 之间来回拖就会糊；
 * transform 是合成层，画布的布局尺寸始终等于文档里的画布尺寸。
 *
 * 配色只引用 `@repo/ui` 的令牌（`var(--color-*)`），本文件不出现色值字面量；
 * 宿主必须加载 `@repo/ui/tokens.css`，否则网格与留白会退化成浏览器默认色。
 */
import type { CSSProperties, ReactNode } from "react";
import { gridStep, type ViewportPoint } from "./viewport-math";

/** 主线间距（画布单位）：对应文档里 50 的整数格，吸附与标尺后面都会用到 */
const GRID_MAJOR = 50;
/** 次线间距（画布单位）：主线的 1/5，只作视觉参考，不参与吸附 */
const GRID_MINOR = 10;

export interface ViewportProps {
  /** 画布宽（画布 px，不是屏幕 px） */
  canvasW: number;
  /** 画布高（画布 px） */
  canvasH: number;
  /** 显示倍率；越界值不在这里夹，宿主用 viewport-math 的 clampScale 处理 */
  scale: number;
  /** 画布原点相对视口左上角的屏幕偏移（屏幕 px） */
  offset: ViewportPoint;
  /** 画网格。默认不画：对齐靠吸附，网格只是辅助 */
  grid?: boolean | undefined;
  /** 画布内容（T19 的 ElementLayer / 播放预览都放这里） */
  children?: ReactNode | undefined;
}

/** 浮点噪声收一收：`10 * 4` 这种乘法不会出问题，但 `0.1 * 3` 会写出 `0.30000000000000004px` */
function px(value: number): string {
  return `${String(Math.round(value * 1000) / 1000)}px`;
}

/**
 * 一族网格线在一个周期内的 stop 序列。
 *
 * 线宽写 `var(--border-width)` 而不是 1px：缩放时线不会变粗，
 * 且色值与线宽都只有 tokens.css 一个来源。
 * 每条线占 `[at, at + 线宽]`，线与线之间用 transparent 补到下一条的位置
 * ——梯度 stop 必须递增，否则浏览器会把它夹到前一个值，周期就错乱了。
 */
function gridStops(majorPx: number, minorPx: number | null): string {
  // 位置 0 一定有一条线：background-position 已经对齐画布原点，这里再留白就错位了
  const lines: { at: number; color: string }[] = [{ at: 0, color: "var(--color-border)" }];
  if (minorPx !== null) {
    for (let k = 1; k * minorPx < majorPx - 1e-9; k += 1) {
      lines.push({ at: k * minorPx, color: "var(--color-bg-disabled)" });
    }
  }

  const stops: string[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (line === undefined) continue;
    const edge = `calc(${px(line.at)} + var(--border-width))`;
    stops.push(`${line.color} ${px(line.at)} ${edge}`);
    const next = index + 1 < lines.length ? lines[index + 1]?.at : majorPx;
    if (next !== undefined && next > line.at) {
      stops.push(`transparent ${edge} ${px(next)}`);
    }
  }
  return stops.join(", ");
}

/**
 * 网格 = 两层 repeating-linear-gradient（一层竖线、一层横线），
 * 每层里同时排好主线（`GRID_MAJOR`）与次线（`GRID_MINOR`）。
 * 主线在屏幕上都不足 4px 了就不画：次线只会更密，二者同进退。
 */
function gridPaint(scale: number): string | undefined {
  const majorPx = gridStep(scale, GRID_MAJOR);
  if (majorPx === null) return undefined;
  const minorPx = gridStep(scale, GRID_MINOR);
  const stops = gridStops(majorPx, minorPx);
  return `repeating-linear-gradient(to right, ${stops}), repeating-linear-gradient(to bottom, ${stops})`;
}

export function Viewport(props: ViewportProps): ReactNode {
  const { canvasW, canvasH, scale, offset, grid, children } = props;

  const frameStyle: CSSProperties = {
    position: "relative",
    // 裁剪：画布外的留白不可编辑（PRD 中央画布那条），滚出去的元素也不许画到工具条上
    overflow: "hidden",
    width: "100%",
    height: "100%",
    backgroundColor: "var(--color-bg-surface)",
  };
  if (grid ?? false) {
    const paint = gridPaint(scale);
    if (paint !== undefined) {
      frameStyle.backgroundImage = paint;
      // 网格跟着画布原点走，缩放与平移时线不会从画布上滑过去
      frameStyle.backgroundPosition = `${px(offset.x)} ${px(offset.y)}`;
    }
  }

  const surfaceStyle: CSSProperties = {
    position: "absolute",
    left: 0,
    top: 0,
    width: canvasW,
    height: canvasH,
    transform: `translate(${px(offset.x)}, ${px(offset.y)}) scale(${String(scale)})`,
    transformOrigin: "0 0",
  };

  return (
    <div
      data-role="ui-viewport"
      className={grid === true ? "ui-viewport ui-viewport--grid" : "ui-viewport"}
      style={frameStyle}
      data-scale={String(scale)}
    >
      <div data-role="ui-viewport-surface" className="ui-viewport-surface" style={surfaceStyle}>
        {children}
      </div>
    </div>
  );
}
