import type { Meta, StoryObj } from "@storybook/react-vite";
import { Color } from "@repo/ui";

const meta = {
  title: "Primitives/Color",
  component: Color,
  args: { value: "#3b82f6", onValueChange: () => {} },
} satisfies Meta<typeof Color>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Invalid: Story = { args: { invalid: true } };
