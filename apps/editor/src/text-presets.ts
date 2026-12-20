/**
 * 6 种文字样式预置（E-03）。
 *
 * 只改**排版**，不改对齐与位置：对齐是作者的版面决定（这一页的标题未必要居中），
 * 预置一键把它改掉，用户下一个动作往往是 Undo。字号/字重/行高/字距/颜色这五项
 * 才是"一套样式"的本体，换完还能在同一位置继续用。
 *
 * 每个预置只发**真正变化**的字段：同一个元素连点两次"标题"，第二次一条命令都不发，
 * 撤销栈里不会多出一步空动作。
 */
import type { DocCommand } from "@repo/editor-core";
import type { TextElement } from "@repo/schema";

export interface TextPreset {
  readonly id: string;
  readonly label: string;
  readonly hint: string;
  readonly style: Readonly<Partial<Omit<TextElement["style"], "underline" | "autoHeight">>>;
}

/** 固定顺序：同一次点击产出的命令序列要稳定，测试才能逐条断言 */
const STYLE_KEYS = ["fontSize", "fontWeight", "lineHeight", "letterSpacing", "color"] as const;

export const TEXT_PRESETS: readonly TextPreset[] = [
  {
    id: "title",
    label: "标题",
    hint: "72px / 粗体 / 1.2 行高 / 紧字距：一页里最大的一行",
    style: { fontSize: 72, fontWeight: 700, lineHeight: 1.2, letterSpacing: -1, color: "#111111" },
  },
  {
    id: "subtitle",
    label: "副标题",
    hint: "48px / 半粗 / 1.35 行高：标题下的一句补充",
    style: { fontSize: 48, fontWeight: 600, lineHeight: 1.35, letterSpacing: 0, color: "#3F3F46" },
  },
  {
    id: "body",
    label: "正文",
    hint: "36px / 常规 / 1.7 行高：能连续读几行的密度",
    style: { fontSize: 36, fontWeight: 400, lineHeight: 1.7, letterSpacing: 0, color: "#111111" },
  },
  {
    id: "emphasis",
    label: "强调",
    hint: "36px / 粗体 / 强调色：一句要人记住的话",
    style: { fontSize: 36, fontWeight: 700, lineHeight: 1.5, letterSpacing: 0, color: "#D92D20" },
  },
  {
    id: "quote",
    label: "引文",
    hint: "32px / 常规 / 1.8 行高 / 灰：引用别人的话",
    style: { fontSize: 32, fontWeight: 400, lineHeight: 1.8, letterSpacing: 0, color: "#52525B" },
  },
  {
    id: "caption",
    label: "注释",
    hint: "24px / 常规 / 灰：图下小字、来源与备注",
    style: { fontSize: 24, fontWeight: 400, lineHeight: 1.4, letterSpacing: 0, color: "#71717A" },
  },
];

export function findTextPreset(id: string): TextPreset | undefined {
  return TEXT_PRESETS.find((preset) => preset.id === id);
}

/**
 * 把预置翻译成命令序列。逐字段比较，值没变就不发——
 * 返回值可能是空数组，调用方据此决定"这一下什么都没发生"。
 */
export function planPresetCommands(
  sceneId: string,
  element: TextElement,
  preset: TextPreset,
): DocCommand[] {
  const commands: DocCommand[] = [];
  for (const key of STYLE_KEYS) {
    const value = preset.style[key];
    if (value === undefined) continue;
    if (element.style[key] === value) continue;
    commands.push({
      kind: "element.patch",
      sceneId,
      elementId: element.id,
      path: `style.${key}`,
      value,
    });
  }
  return commands;
}
