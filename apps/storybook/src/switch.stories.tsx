import type { Meta, StoryObj } from "@storybook/react-vite";
import { Switch } from "@repo/ui";

const meta = {
  title: "Primitives/Switch",
  component: Switch,
  args: { value: true, onValueChange: () => {} },
} satisfies Meta<typeof Switch>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Invalid: Story = { args: { invalid: true } };
