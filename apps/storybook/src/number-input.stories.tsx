import type { Meta, StoryObj } from "@storybook/react-vite";
import { NumberInput } from "@repo/ui";

const meta = {
  title: "Primitives/NumberInput",
  component: NumberInput,
  args: { value: 12, onValueChange: () => {}, step: 1, min: 0, max: 100 },
} satisfies Meta<typeof NumberInput>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Invalid: Story = { args: { invalid: true } };
