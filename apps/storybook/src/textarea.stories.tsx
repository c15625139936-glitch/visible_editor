import type { Meta, StoryObj } from "@storybook/react-vite";
import { Textarea } from "@repo/ui";

const meta = {
  title: "Primitives/Textarea",
  component: Textarea,
  args: { value: "多行文本示例，用于观察行距与换行表现", onValueChange: () => {}, rows: 4, maxLength: 200 },
} satisfies Meta<typeof Textarea>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Invalid: Story = { args: { invalid: true } };
