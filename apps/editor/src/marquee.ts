/**
 * 框选几何（T15-b）。
 *
 * 纯函数，只做「矩形与元素像素框的交叠判定」，不碰 React、不读 DOM。
 * 坐标是**画布 px**（与 toPixelRect 同一套：left=x·W、top=y·H、width·w·W、height·h·W）。
 * 旋转元素按轴对齐外框参与判定——精确的旋转多边形相交另有一刀，这里先不承诺。
 */

export interface MarqueeRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface MarqueeItem {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** 由「按下点 + 当前点」得到规范矩形（宽高恒为正） */
export function marqueeRect(
  anchor: { readonly x: number; readonly y: number },
  point: { readonly x: number; readonly y: number },
): MarqueeRect {
  return {
    x: Math.min(anchor.x, point.x),
    y: Math.min(anchor.y, point.y),
    width: Math.abs(point.x - anchor.x),
    height: Math.abs(point.y - anchor.y),
  };
}

/**
 * 与框选矩形**有面积交叠**的元素 id，按 items 顺序返回。
 * 仅边框相切（交叠面积为 0）不算命中——这与「框选要圈住东西」的直觉一致。
 */
export function idsWithinMarquee(region: MarqueeRect, items: readonly MarqueeItem[]): string[] {
  const left = region.x;
  const top = region.y;
  const right = region.x + region.width;
  const bottom = region.y + region.height;
  const hits: string[] = [];
  for (const item of items) {
    const overlapW = Math.min(right, item.x + item.width) - Math.max(left, item.x);
    const overlapH = Math.min(bottom, item.y + item.height) - Math.max(top, item.y);
    if (overlapW > 0 && overlapH > 0) hits.push(item.id);
  }
  return hits;
}
