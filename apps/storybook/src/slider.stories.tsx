import type { Meta, StoryObj } from "@storybook/react-vite";
import { Slider } from "@repo/ui";

const meta = {
  title: "Primitives/Slider",
  component: Slider,
  args: { value: 40, min: 0, max: 100, step: 1, unit: "%", onValueChange: () => {} },
} satisfies Meta<typeof Slider>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Invalid: Story = { args: { invalid: true } };
