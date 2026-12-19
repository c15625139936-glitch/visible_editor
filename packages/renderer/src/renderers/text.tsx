/**
 * 文字渲染器（X06）。
 *
 * 只填内容，不定位：外层容器已经把 rect 换成像素并负责 rotate，这里再写
 * position/left/top 就成了第二套布局（02 第 5.4 节纪律 1）。
 * `100%` 是相对父容器的填充，不是像素换算，允许出现。
 */
import type { CSSProperties, ReactNode } from "react";
import { revealedChars } from "../progress";
import type { ElementSlotArgs } from "../SceneRenderer";
import { registerElementRenderer } from "./registry";

function renderText(args: ElementSlotArgs): ReactNode {
  const { element } = args;
  // 注册表已按 type 分发过，这个判断只为收窄 Element 联合
  if (element.type !== "text") return null;

  const style: CSSProperties = {
    width: "100%",
    height: "100%",
    fontSize: element.style.fontSize,
    fontFamily: element.style.fontFamily,
    fontWeight: element.style.fontWeight,
    color: element.style.color,
    textAlign: element.style.align,
    lineHeight: element.style.lineHeight,
    letterSpacing: element.style.letterSpacing,
    // 保留文档里的换行；超出框体直接裁掉，不撑破画布
    whiteSpace: "pre-wrap",
    overflow: "hidden",
  };

  // 打字机（T54）：reveal 是 0–1 的进度，按已显示字符数切开。
  // 未显示的那部分用 visibility:hidden **留占位**，不是直接不渲染——否则居中 / 右对齐的
  // 文字会在每个字出现时整体左移，看起来像在抖。
  const reveal = args.props.reveal;
  const total = Array.from(element.text).length;
  const shown =
    reveal === undefined || !Number.isFinite(reveal) ? total : revealedChars(element.text, reveal);
  const chars = Array.from(element.text);

  return (
    <div data-role="element-text" style={style}>
      {shown >= total ? (
        element.text
      ) : (
        <>
          <span data-role="element-text-visible">{chars.slice(0, shown).join("")}</span>
          <span data-role="element-text-pending" style={{ visibility: "hidden" }}>
            {chars.slice(shown).join("")}
          </span>
        </>
      )}
    </div>
  );
}

export const textRenderer = registerElementRenderer("text", renderText);
