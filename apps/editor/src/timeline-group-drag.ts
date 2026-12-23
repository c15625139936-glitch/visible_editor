/**
 * 整组拖动的判定（M6）。
 *
 * 只有一种情况该按"整组"处理：拖的块本身在选中集合里、集合不止一块、且它们都是同一场景的元素。
 * 其它情况一律按单块（`null`）——包括"选中了三块但拖的是没选中的第四块"：那时用户拖的是第四块，
 * 不该顺手把选中集合一起搬走。
 *
 * 返回的是**位移 delta**（毫秒），不是目标位置：用户拖的是相对位移，同 delta 才保证间距不变。
 */
import type { BlockMoveIntent } from "@repo/editor-ui";

export function groupDragDelta(
  intent: BlockMoveIntent,
  selectedElementIds: readonly string[],
  scene: { readonly elements: readonly { readonly id: string; readonly timing: { readonly start: number } }[] } | undefined,
): number | null {
  if (intent.kind !== "element") return null;
  if (intent.elementId === undefined) return null;
  if (selectedElementIds.length < 2) return null;
  if (!selectedElementIds.includes(intent.elementId)) return null;
  if (scene === undefined) return null;
  const element = scene.elements.find((item) => item.id === intent.elementId);
  if (element === undefined) return null;
  return Math.round(intent.startMs - element.timing.start);
}
