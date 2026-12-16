/**
 * 层级操作的命令编译（T15-a2）。
 *
 * `planLayer` 只算「谁挪到第几位」，这一层把它变成 `element.reorder` 命令数组，
 * 交给 `applyDocCommands` **一次提交**——这就是 docs 107 §4 第 3 条「一次点击 = 一条历史」
 * 的实现方式。不需要给 store 加「命令组」机制：`applyDocCommands` 本来就是
 * 「全部成功才落一次 commit」，对齐/分布（一次点击 N 条 `element.transform`）走的同一条路。
 *
 * 为什么单独抽一个函数而不是在 TopBar 里现编：`sceneId` 是运行期值，`planLayer` 是纯排列，
 * 中间这层映射值得有自己的单测——不然「toIndex 少加一」这类错误只能靠 e2e 兜。
 */
import { planLayer, type DocCommand, type LayerOp } from "@repo/editor-core";

export interface LayerAction {
  readonly op: LayerOp;
  /** 顶栏按钮上的短标签 */
  readonly label: string;
  /** e2e / Storybook 的稳定锚点 */
  readonly role: string;
}

/** 四个按钮：顺序按「顶 → 上 → 下 → 底」，与视觉直觉一致 */
export const LAYER_ACTIONS: readonly LayerAction[] = [
  { op: "top", label: "置顶", role: "ui-layer-top" },
  { op: "up", label: "上移", role: "ui-layer-up" },
  { op: "down", label: "下移", role: "ui-layer-down" },
  { op: "bottom", label: "置底", role: "ui-layer-bottom" },
];

export function layerCommands(
  sceneId: string,
  ids: readonly string[],
  selected: readonly string[],
  op: LayerOp,
): readonly DocCommand[] {
  return planLayer(ids, selected, op).map((step) => ({
    kind: "element.reorder" as const,
    sceneId,
    elementId: step.id,
    toIndex: step.to,
  }));
}
