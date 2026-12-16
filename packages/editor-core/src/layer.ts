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
  return stepsTo(ids, target, op, chosen);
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

/**
 * 由目标排列反推步骤：**只挪被选中的元素**，每步的 `to` 都是「此刻」的下标。
 *
 * 首版是「从低位到高位逐位就位」——目标排列能到，但挪的可能是**没被选中**的元素：
 * 置顶单个 `b` 时它产出 `{ id: "c", to: 1 }`。顺序看起来没错，可命令里的 `elementId`
 * 会进错误信息、日志和 `element.reorder` 的逆，指向用户没选的元素就是错的。
 *
 * 两条不变量撑住「只挪选中也一定到得了目标」：
 * ① 未选中的元素在 current 与 target 里**相对顺序相同**（四条操作都不打乱它们）；
 * ② 被选中的元素相对顺序也相同（`reassemble` 的顶层过滤保序）。
 * 于是只要每个选中元素都回到自己的最终下标，整体排列必然等于 target。
 *
 * **处理方向必须与移动方向一致**：`top/down` 是下标增大 → 从高往低处理；`bottom/up` 是减小
 * → 从低往高。反了会把同块的另一个选中元素推过头：`[b,c]` 置顶时先挪 `b`，`c` 就只能落在
 * `b` 后面。这条在 VM 上用 n≤7 的全子集穷举验过（0 失败），别凭直觉改。
 */
function stepsTo(
  ids: readonly string[],
  target: readonly string[],
  op: LayerOp,
  chosen: Set<string>,
): readonly LayerStep[] {
  const finalIndex = new Map<string, number>();
  target.forEach((id, index) => {
    finalIndex.set(id, index);
  });

  const movers = ids.filter((id) => chosen.has(id));
  if (op === "top" || op === "down") movers.reverse();

  const work = [...ids];
  const steps: LayerStep[] = [];
  for (const id of movers) {
    const to = finalIndex.get(id)!;
    const at = work.indexOf(id);
    if (at === to) continue;
    work.splice(at, 1);
    work.splice(to, 0, id);
    steps.push({ id, to });
  }
  return steps;
}
