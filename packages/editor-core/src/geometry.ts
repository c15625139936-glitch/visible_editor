/**
 * 对齐与分布（T16-c）：纯几何，不碰命令表、不碰 store。
 *
 * 单位与文档一致（0–1 相对值）。只回「每个矩形应该挪到哪」，不回 delta——
 * delta 由调用方按自己那份快照算，避免两边各算一次导致 1px 漂移。
 * 多选 UI 与命令（element.transform 批量）留到 T15 之后接，本模块只负责算。
 */

export interface AlignBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface Position {
  readonly x: number;
  readonly y: number;
}

export type AlignMode = "left" | "hcenter" | "right" | "top" | "vcenter" | "bottom";

export type DistributeAxis = "x" | "y";

function unionOf(boxes: readonly AlignBox[]): { minX: number; maxX: number; minY: number; maxY: number } {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const box of boxes) {
    if (box.x < minX) minX = box.x;
    if (box.x + box.width > maxX) maxX = box.x + box.width;
    if (box.y < minY) minY = box.y;
    if (box.y + box.height > maxY) maxY = box.y + box.height;
  }
  return { minX, maxX, minY, maxY };
}

/** 以整组包围盒为基准对齐；非该轴的那个坐标原样返回 */
export function alignPositions(boxes: readonly AlignBox[], mode: AlignMode): readonly Position[] {
  if (boxes.length === 0) return [];
  const union = unionOf(boxes);
  const centerX = (union.minX + union.maxX) / 2;
  const centerY = (union.minY + union.maxY) / 2;

  return boxes.map((box) => {
    switch (mode) {
      case "left":
        return { x: union.minX, y: box.y };
      case "hcenter":
        return { x: centerX - box.width / 2, y: box.y };
      case "right":
        return { x: union.maxX - box.width, y: box.y };
      case "top":
        return { x: box.x, y: union.minY };
      case "vcenter":
        return { x: box.x, y: centerY - box.height / 2 };
      case "bottom":
        return { x: box.x, y: union.maxY - box.height };
    }
  });
}

/**
 * 等间隙分布：首尾两个不动，中间的按**间隙相等**排（Figma 的 distribute spacing）。
 * 少于 3 个没有中间元素可动，原样返回。
 * 间隙可以为负（元素重叠时仍然等分），不在这里做「防重叠」修正。
 */
export function distributePositions(boxes: readonly AlignBox[], axis: DistributeAxis): readonly Position[] {
  const out: Position[] = boxes.map((box) => ({ x: box.x, y: box.y }));
  if (boxes.length < 3) return out;

  const startOf = (box: AlignBox): number => (axis === "x" ? box.x : box.y);
  const sizeOf = (box: AlignBox): number => (axis === "x" ? box.width : box.height);

  const order = boxes.map((_, index) => index).sort((a, b) => startOf(boxes[a]!) - startOf(boxes[b]!));
  const first = order[0]!;
  const last = order[order.length - 1]!;
  const span = startOf(boxes[last]!) + sizeOf(boxes[last]!) - startOf(boxes[first]!);
  const sumSize = boxes.reduce((sum, box) => sum + sizeOf(box), 0);
  const gap = (span - sumSize) / (boxes.length - 1);

  let cursor = startOf(boxes[first]!);
  for (const index of order) {
    const box = boxes[index]!;
    const next = axis === "x" ? { x: cursor, y: box.y } : { x: box.x, y: cursor };
    out[index] = next;
    cursor += sizeOf(box) + gap;
  }
  return out;
}
