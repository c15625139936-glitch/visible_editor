/** 属性面板（T20）：受控组件，元素值从 props 现读、改动走 onPatch。 */
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Inspector } from "@repo/editor-ui";
import { createElement } from "@repo/element-spec";

const text = createElement("text", { text: "双击编辑文字" });
const shape = createElement("shape", { shape: "ellipse", fill: "#3b82f6" });

const meta = {
  title: "EditorUI/Inspector",
  component: Inspector,
  args: { element: text, type: "text", onPatch: () => undefined },
} satisfies Meta<typeof Inspector>;

export default meta;
type Story = StoryObj<typeof meta>;

export const TextElement: Story = {};

export const ShapeElement: Story = { args: { element: shape, type: "shape" } };

/** 未知类型：`buildPanelSpec` 的合法入参（存量文档可能带旧名字），面板应给出空分组而不是崩 */
export const UnknownType: Story = { args: { type: "legacy-type" } };
