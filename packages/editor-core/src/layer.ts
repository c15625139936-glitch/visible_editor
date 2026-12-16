/**
 * 层级操作的下标计划（T15-a1）。
 *
 * 命令面只有一条 `element.reorder {sceneId, elementId, toIndex}`（T03 冻结），四条层级操作
 * （置顶 / 置底 / 上移一格 / 下移一格）**都不新增 kind**，而是把它编译成一步或几步 reorder。
 * 本函数只做「从哪挪到哪」的纯几何（其实是纯排列），不碰 doc、不碰命令——这样边界
 * （全选 no-op、已在顶/已在底、相邻两个都选中）能在单测里穷举完，不用起浏览器。
 *
 * 三条约定（docs 107 §4）：
 * - **相对顺序不变**：`[a,c]` 一起置顶后仍是 `…a, c`，不会因为挪动而互相换位。
 * - **上移从低往高扫、下移从高往低扫**：相邻两个都选中时先挪上面的会让下面那个被顶回来，
 *   净位移为 0；按扫描方向逐个交换，连续块才会整体上/下移一格。
 * - **no-op 返回空数组**：调用方据此把按钮置灰（宁可不发，也不发一条 doc 里看不出变化的命令）。
 */

export type LayerOp = "top" | "bottom" | "up" | "down";

/** 一步 reorder：把 `id` 提到当时的第 `to` 位（按步骤顺序逐条应用） */
export interface LayerStep {
  readonly id: string;
  readonly to: number;
}

export const LAYER_OPS: readonly LayerOp[] = ["top", "up", "down", "bottom"];

export function planLayer(
  ids: readonly string[],
  selected: readonly string[],
  op: LayerOp,
): readonly LayerStep[] {
  const count = ids.length;
  if (count === 0) return [];

  const present = ids.filter((id) => selected.includes(id));
  const chosen = new Set(present);
  if (chosen.size === 0) return [];

  const target = reassemble(ids, chosen, op);
  return stepsTo(ids, target);
}

/** 按操作算出目标排列（按 id 序列，不产生步骤） */
function reassemble(ids: readonly string[], chosen: Set<string>, op: LayerOp): readonly string[] {
  if (op === "top") return [...ids.filter((id) => !chosen.has(id)), ...ids.filter((id) => chosen.has(id))];
  if (op === "bottom") return [...ids.filter((id) => chosen.has(id)), ...ids.filter((id) => !chosen.has(id))];

  // up：从低往高扫，选中且上面那个没选中 → 交换；连续块因此整体上移一格
  const order = [...ids];
  if (op === "up") {
    for (let i = 1; i < order.length; i += 1) {
      const id = order[i]!;
      if (!chosen.has(id)) continue;
      const above = order[i - 1]!;
      if (chosen.has(above)) continue;
      order[i - 1] = id;
      order[i] = above;
    }
    return order;
  }

  // down：从高往低扫，对称
  for (let i = order.length - 2; i >= 0; i -= 1) {
    const id = order[i]!;
    if (!chosen.has(id)) continue;
    const below = order[i + 1]!;
    if (chosen.has(below)) continue;
    order[i + 1] = id;
    order[i] = below;
  }
  return order;
}

/** 由目标排列反推步骤：从低位到高位逐位就位，因此每步的 `to` 都是「此刻」的下标 */
function stepsTo(ids: readonly string[], target: readonly string[]): readonly LayerStep[] {
  const work = [...ids];
  const steps: LayerStep[] = [];
  for (let position = 0; position < target.length; position += 1) {
    const id = target[position]!;
    const at = work.indexOf(id);
    if (at === position) continue;
    work.splice(at, 1);
    work.splice(position, 0, id);
    steps.push({ id, to: position });
  }
  return steps;
}
