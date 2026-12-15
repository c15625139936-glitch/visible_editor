/** 三层轨道时间轴（T28-a）：用倒计时模板当素材——它有三个场景且带关键帧轨。 */
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Timeline, templateById } from "@repo/editor-ui";

const doc = templateById("tpl-countdown").doc;
const first = doc.scenes[0]!.id;

const meta = {
  title: "EditorUI/Timeline",
  component: Timeline,
  parameters: { layout: "fullscreen" },
  args: {
    doc,
    selectedSceneId: first,
    // 不给实测宽度时靠 viewportPx 兜底（SSR / 测试同一条路）
    viewportPx: 960,
    playheadMs: 800,
  },
} satisfies Meta<typeof Timeline>;

export default meta;
type Story = StoryObj<typeof meta>;

/** 只读：播放头由宿主给，块不可拖 */
export const Playhead: Story = {};

/** 可交互：拖拽 / 分割 / 选帧都接上空回调，用来观察命中区与光标 */
export const Interactive: Story = {
  args: {
    onBlockMove: () => undefined,
    onBlockSplit: () => undefined,
    onKeyframeSelect: () => undefined,
    onSelectScene: () => undefined,
    onSeekMs: () => undefined,
  },
};
