/** editor-ui 的模板选择面板（T43-b）：六套卡片 + 关闭 / 插入两个可选项。 */
import type { Meta, StoryObj } from "@storybook/react-vite";
import { TemplateGallery } from "@repo/editor-ui";

const meta = {
  title: "EditorUI/TemplateGallery",
  component: TemplateGallery,
  // 面板是整块浮层（自带 92vw 宽度），居中的 layout 会把它挤成一条
  parameters: { layout: "fullscreen" },
  args: { onPick: () => undefined, onClose: () => undefined },
} satisfies Meta<typeof TemplateGallery>;

export default meta;
type Story = StoryObj<typeof meta>;

/** 只有「用这套」——新建作品的入口形态 */
export const Picker: Story = {};

/** 多了「插入当前作品」——T43-d 的形态 */
export const WithInsert: Story = { args: { onInsert: () => undefined } };
