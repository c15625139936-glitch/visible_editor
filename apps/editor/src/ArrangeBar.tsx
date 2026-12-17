/**
 * 排列区（`UI-01`）：对齐 6 / 分布 2 / 层级 4，从顶栏搬进右栏。
 *
 * **为什么搬家，而不是把标签缩小或加“更多”菜单**：这 12 个按钮全是**选中态操作**
 * ——没选中时它们只有一种状态：禁用。放在顶栏有两个后果：1280 宽下把「新建 / 标题 /
 * 当前场景 / 画布胶囊 / 主题 / 分享 / 保存态」挤到拆行、截字；而且一排灰按钮常驻视野，
 * 让人以为“本该能用、只是坏了”。搬到右栏后位置也跟着语义走：它们就长在“你选中的东西”
 * 旁边，选中/多选时才可用。
 *
 * **为什么空态（未选中元素）也要挂这份组件**：`e2e/t16f-align.spec.ts` 的第一条断言是
 * “0 个选中时 6 个对齐钮全部 `toBeDisabled`”——`toBeDisabled` 要求元素**存在**于 DOM。
 * 若只在选中分支渲染，未选中时按钮不存在、那条护栏就会红。所以空态也渲染（全禁用），
 * 这既保住既有 e2e，也让“这些钮存在但需要先选元素”这件事可见。
 *
 * **行为口径不变**（与顶栏时期逐字一致，只是换了宿主）：
 * - 对齐：N 个元素各发一条 `element.transform`，塞进一次 `applyDocCommands` → 一次点击一条历史；
 * - `locked` 元素参与几何（作 union 基准）但不接收位移，对齐不是绕过 `locked` 的例外；
 * - 与现值一致的计划要剔掉（`filterUnchanged`），重复点同一个钮不在撤销栈里留空步；
 * - 层级：`layerCommands` 返回空数组（全选 / 已在顶 / 已在底）时按钮置灰且不发命令。
 */
import type { CSSProperties, ReactNode } from "react";
import { useMemo } from "react";
import type { DocCommand, LayerOp } from "@repo/editor-core";
import { useEditor } from "./app-provider.tsx";
import { filterUnchanged, planAlign, type AlignAction } from "./align-actions.ts";
import { LAYER_ACTIONS, layerCommands } from "./layer-commands.ts";

const GROUP_STYLE: CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: "4px",
};

const LABEL_STYLE: CSSProperties = {
  fontFamily: "var(--font-family-ui)",
  fontSize: "var(--font-size-sm)",
  color: "var(--color-text-muted)",
  marginRight: "2px",
};

const BUTTON_STYLE: CSSProperties = {
  padding: "2px 6px",
  border: "var(--border-width) solid var(--color-border)",
  borderRadius: "4px",
  backgroundColor: "transparent",
  font: "inherit",
  whiteSpace: "nowrap",
};

const MUTED_STYLE: CSSProperties = { color: "var(--color-text-muted)" };

/** 对齐 / 分布按钮：min = 最少选中数（对齐 2、分布 3） */
const ALIGN_ACTIONS: readonly { action: AlignAction; label: string; min: number }[] = [
  { action: "left", label: "左", min: 2 },
  { action: "hcenter", label: "水平中", min: 2 },
  { action: "right", label: "右", min: 2 },
  { action: "top", label: "上", min: 2 },
  { action: "vcenter", label: "垂直中", min: 2 },
  { action: "bottom", label: "下", min: 2 },
  { action: "distribute-x", label: "横分布", min: 3 },
  { action: "distribute-y", label: "竖分布", min: 3 },
];

export function ArrangeBar(): ReactNode {
  const { canvas, scene, selectedElements, applyDocCommands } = useEditor();

  const handleAlign = (action: AlignAction): void => {
    const plans = planAlign(
      selectedElements.map((element) => ({ id: element.id, transform: element.transform })),
      action,
      { width: canvas.width, height: canvas.height },
    );
    if (plans.length === 0) return;
    const movable = plans.filter((plan) => {
      const target = selectedElements.find((element) => element.id === plan.id);
      return target !== undefined && !target.locked;
    });
    if (movable.length === 0) return;
    const changed = filterUnchanged(movable, selectedElements);
    if (changed.length === 0) return;
    applyDocCommands(
      changed.map(
        (plan): DocCommand => ({
          kind: "element.transform",
          sceneId: scene.id,
          elementId: plan.id,
          transform: { x: plan.x, y: plan.y, w: plan.width, h: plan.height },
        }),
      ),
      "align " + action,
    );
  };

  const layerIds = scene.elements.map((element) => element.id);
  const selectedIds = selectedElements.map((element) => element.id);
  const layerDisabled = useMemo(() => {
    const disabled: Record<string, boolean> = {};
    for (const item of LAYER_ACTIONS) {
      disabled[item.op] = layerCommands(scene.id, layerIds, selectedIds, item.op).length === 0;
    }
    return disabled;
  }, [scene.id, layerIds, selectedIds]);

  const handleLayer = (op: LayerOp): void => {
    const commands = layerCommands(scene.id, layerIds, selectedIds, op);
    if (commands.length === 0) return;
    applyDocCommands(commands, "layer " + op);
  };

  return (
    <section data-role="editor-arrange" style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }}>
      <span data-role="editor-align-group" style={GROUP_STYLE}>
        <span style={LABEL_STYLE}>对齐</span>
        {ALIGN_ACTIONS.map((item) => (
          <button
            key={item.action}
            type="button"
            data-role={"ui-align-" + item.action}
            disabled={selectedElements.length < item.min}
            style={{
              ...BUTTON_STYLE,
              ...MUTED_STYLE,
              cursor: selectedElements.length < item.min ? "default" : "pointer",
              opacity: selectedElements.length < item.min ? 0.4 : 1,
            }}
            onClick={() => {
              handleAlign(item.action);
            }}
          >
            {item.label}
          </button>
        ))}
      </span>
      <span data-role="editor-layer-group" style={GROUP_STYLE}>
        <span style={LABEL_STYLE}>层级</span>
        {LAYER_ACTIONS.map((item) => (
          <button
            key={item.op}
            type="button"
            data-role={item.role}
            disabled={layerDisabled[item.op]}
            style={{
              ...BUTTON_STYLE,
              ...MUTED_STYLE,
              cursor: layerDisabled[item.op] ? "default" : "pointer",
              opacity: layerDisabled[item.op] ? 0.4 : 1,
            }}
            onClick={() => {
              handleLayer(item.op);
            }}
          >
            {item.label}
          </button>
        ))}
      </span>
    </section>
  );
}
