import type { Meta, StoryObj } from "@storybook/react-vite";
import { Select } from "@repo/ui";

const meta = {
  title: "Primitives/Select",
  component: Select,
  args: { value: "md", options: [{ value: "sm", label: "小" }, { value: "md", label: "中" }, { value: "lg", label: "大" }], onValueChange: () => {} },
} satisfies Meta<typeof Select>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Invalid: Story = { args: { invalid: true } };
