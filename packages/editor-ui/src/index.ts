/**
 * @repo/editor-ui 对外入口。
 *
 * 本期只有 X08 的面板生成层，它是纯数据：不 import React、不碰 store。
 * 画布、选中框、`<Inspector />` 组件都在 T20 落地后再往这里加，
 * 届时依赖方向仍是 `ui ← editor-ui ← apps/editor`（01 第 3 节）。
 *
 * 值读写刻意不重新导出：`getFieldValue` / `setFieldValue` 已由 `@repo/element-spec`
 * 提供（X04），面板 key 直接喂给那一对函数；在这里起别名会多出第三个名字。
 */
export {
  CONTROL_BINDINGS,
  GROUP_ORDER,
  buildPanelSpec,
  panelSpecOf,
  type ControlBinding,
  type PanelField,
  type PanelGroup,
  type PanelSpec,
} from "./inspector/panel-spec";
