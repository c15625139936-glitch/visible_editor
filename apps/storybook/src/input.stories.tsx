import type { Meta, StoryObj } from "@storybook/react-vite";
import { Input } from "@repo/ui";

const meta = {
  title: "Primitives/Input",
  component: Input,
  args: { value: "封面标题", onValueChange: () => {}, placeholder: "输入标题" },
} satisfies Meta<typeof Input>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Invalid: Story = { args: { invalid: true } };
