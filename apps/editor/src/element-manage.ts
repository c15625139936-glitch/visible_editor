/**
 * 元素增删两条（`ELM-01`）：`element.remove` / `element.add`。
 *
 * `AUD-01` 审计里这两条也是"有命令无手势"——而"删不掉画布上的东西"是用户最先撞上的墙。
 * 这一层只产**数据形状**与**判断**，不碰 doc：`element.add` 要一条完整合法的 `TextElement`，
 * 拼错一个字段就是写库失败，所以默认值集中在这里，一处改、全处一致。
 *
 * 两条判断值得单独说：
 * 1. **锁定的元素不删**：`locked` 的语义是"别动它"，删除是比拖动更彻底的"动"。
 *    真删了就撤不回来（用户得先想起来 Ctrl+Z 才行），所以拒绝并指路"先解锁"。
 * 2. **文字不能为空**：`TextElement.text` 是 `min(1)`，新建一条空文字的块等于给文档塞脏数据；
 *    默认给「新文本」，用户直接往上打字就行。
 */
import { LIMITS } from "@repo/schema";
import type { TextElement } from "@repo/schema";

export type RemovePlan = { readonly ok: true } | { readonly ok: false; readonly reason: string };

/** 删除判断：未找到 / 已锁定 / 场景元素数法无妨（删除不会越界） */
export function planElementRemove(input: {
  readonly elements: readonly { readonly id: string; readonly locked: boolean }[];
  readonly elementId: string;
}): RemovePlan {
  const target = input.elements.find((element) => element.id === input.elementId);
  if (target === undefined) return { ok: false, reason: "找不到要删除的元素" };
  if (target.locked) return { ok: false, reason: "元素已锁定，先解锁再删" };
  return { ok: true };
}

export interface NewTextInput {
  readonly sceneId: string;
  readonly elementId: string;
  /** 场景时长：新元素的 timing 铺满整幕，理由是"新建了却只显示一半"比"看不见"更费解 */
  readonly sceneDurationMs: number;
  /** 落在最上层：`zIndex` 取场景现有最大值 +1 */
  readonly elements: readonly { readonly zIndex: number }[];
  /** 字数上限来自 schema；名字超长会写库失败 */
  readonly label?: string | undefined;
}

export type AddPlan = { readonly ok: true; readonly element: TextElement } | { readonly ok: false; readonly reason: string };

export const NEW_TEXT_TEXT = "新文本";

export function planTextElementAdd(input: NewTextInput): AddPlan {
  if (input.elements.length >= LIMITS.elementsPerScene) {
    return {
      ok: false,
      reason: `本场景元素已到上限 ${String(LIMITS.elementsPerScene)}，先删一个再新建`,
    };
  }
  let maxZ = 0;
  for (const element of input.elements) {
    if (element.zIndex > maxZ) maxZ = element.zIndex;
  }
  const label = (input.label ?? NEW_TEXT_TEXT).slice(0, 120);
  return {
    ok: true,
    element: {
      id: input.elementId,
      name: label,
      type: "text",
      text: NEW_TEXT_TEXT,
      transform: { x: 0.1, y: 0.35, width: 0.6, height: 0.25, rotation: 0 },
      opacity: 1,
      // 上限是 10000：不断在顶上加能顶到出界，到了就夹住而不是写非法值
      zIndex: Math.min(10000, maxZ + 1),
      locked: false,
      timing: { start: 0, duration: Math.max(1, input.sceneDurationMs) },
      style: {
        fontSize: 40,
        fontFamily: "system-ui",
        fontWeight: 400,
        color: "#111111",
        align: "left",
        lineHeight: 1.4,
        letterSpacing: 0,
      },
    },
  };
}
