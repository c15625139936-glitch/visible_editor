/**
 * 文字渲染器（X06 + E-03 富文本）。
 *
 * 只填内容，不定位：外层容器已经把 rect 换成像素并负责 rotate，这里再写
 * position/left/top 就成了第二套布局（02 第 5.4 节纪律 1）。
 * `100%` 是相对父容器的填充，不是像素换算，允许出现。
 *
 * 两条与安全有关的纪律（E-03「渲染侧白名单过滤，禁止内联 HTML」）：
 * - 文字一律作为 React 的**文本子节点**输出，绝不 `dangerouslySetInnerHTML`，也绝不拼
 *   `<span>` 字符串。React 会把 `<img onerror=…>` 原样当字面量插进 DOM，浏览器不会解析它。
 * - `runs` 从文档读出来之后先过 `textSegments()`：只认白名单里的五个键，颜色必须匹配
 *   `#RGB/A`，其余键（`href` / `style` / `onclick`…）一律丢弃。schema 已经 strictObject
 *   拒过一遍，这里再收一遍是因为渲染器是播放页与导出的唯一出口——快照可能是别人手搓的。
 */
import type { CSSProperties, ReactNode } from "react";
import type { TextElement } from "@repo/schema";
import { revealedChars } from "../progress";
import type { ElementSlotArgs } from "../SceneRenderer";
import { registerElementRenderer } from "./registry";

/** 白名单收过之后的一段：字段全平铺，渲染时不需要再判断来源 */
export interface TextSegment {
  readonly text: string;
  readonly bold: boolean;
  readonly italic: boolean;
  readonly underline: boolean;
  readonly color?: string;
}

const HEX_COLOR = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

function readString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/**
 * 把 `element.runs` 收成渲染用的段列表。**没有 `runs` 时返回单段**，
 * 这样"老文档"与"分段文档"在下游只有一条代码路径。
 *
 * 全部段都被过滤空（`text: ""` 之类）时退回整段 `element.text`：
 * 宁可丢掉分段样式，也不能让画布上凭空少一块文字。
 */
export function textSegments(element: TextElement): readonly TextSegment[] {
  const raw: readonly unknown[] = Array.isArray(element.runs) ? element.runs : [];
  const segments: TextSegment[] = [];
  for (const item of raw) {
    if (typeof item !== "object" || item === null) continue;
    const record = item as Record<string, unknown>;
    const text = readString(record["text"]);
    if (text === undefined || text === "") continue;
    const color = readString(record["color"]);
    segments.push({
      text,
      bold: record["bold"] === true,
      italic: record["italic"] === true,
      underline: record["underline"] === true,
      // 颜色只保留合法十六进制；非法值当作"没写"，落到元素级颜色
      ...(color !== undefined && HEX_COLOR.test(color) ? { color } : {}),
    });
  }
  if (segments.length === 0) {
    return [{ text: element.text, bold: false, italic: false, underline: false }];
  }
  return segments;
}

/** 段样式：只有真开着的键才写进 style，免得给未加粗的文字盖一层 400 把元素级字重顶掉 */
function segmentStyle(
  segment: TextSegment,
  visible: boolean,
): CSSProperties {
  const style: CSSProperties = {};
  if (segment.bold) style.fontWeight = 700;
  if (segment.italic) style.fontStyle = "italic";
  if (segment.underline) style.textDecoration = "underline";
  if (segment.color !== undefined) style.color = segment.color;
  // 打字机未显示的部分留占位（visibility:hidden），不是不渲染：
  // 否则居中 / 右对齐的文字会在每个字出现时整体左移，看起来像在抖。
  if (!visible) style.visibility = "hidden";
  return style;
}

function renderRuns(
  element: TextElement,
  segments: readonly TextSegment[],
  shown: number,
): ReactNode {
  const total = Array.from(element.text).length;
  // 进度按整段文字的码点数切开；每段只截自己覆盖到的那一截
  let offset = 0;
  return segments.map((segment, index) => {
    const chars = Array.from(segment.text);
    const start = offset;
    offset += chars.length;
    if (shown >= total) {
      return (
        <span key={index} data-role="element-text-run" style={segmentStyle(segment, true)}>
          {segment.text}
        </span>
      );
    }
    const visibleCount = Math.max(0, Math.min(chars.length, shown - start));
    const visible = chars.slice(0, visibleCount).join("");
    const pending = chars.slice(visibleCount).join("");
    return (
      <span key={index} data-role="element-text-run">
        {visible === "" ? null : (
          <span data-role="element-text-visible" style={segmentStyle(segment, true)}>
            {visible}
          </span>
        )}
        {pending === "" ? null : (
          <span data-role="element-text-pending" style={segmentStyle(segment, false)}>
            {pending}
          </span>
        )}
      </span>
    );
  });
}

function renderText(args: ElementSlotArgs): ReactNode {
  const { element } = args;
  // 注册表已按 type 分发过，这个判断只为收窄 Element 联合
  if (element.type !== "text") return null;

  const autoHeight = element.style.autoHeight === true;
  const style: CSSProperties = {
    width: "100%",
    // 自动撑高：高度交给内容，超出部分不再裁（否则这段功能等于没做）。
    // 元素矩形（选中框、命中区）仍按 transform.height —— 见 docs 179 的已知限制。
    ...(autoHeight
      ? { height: "auto", minHeight: "100%", overflow: "visible" }
      : { height: "100%", overflow: "hidden" }),
    fontSize: element.style.fontSize,
    fontFamily: element.style.fontFamily,
    fontWeight: element.style.fontWeight,
    color: element.style.color,
    textAlign: element.style.align,
    lineHeight: element.style.lineHeight,
    letterSpacing: element.style.letterSpacing,
    ...(element.style.underline === true ? { textDecoration: "underline" } : {}),
    // 保留文档里的换行；长英文词按框宽断开，中文本来就按字断
    whiteSpace: "pre-wrap",
    overflowWrap: "break-word",
  };

  // 打字机（T54）：reveal 是 0–1 的进度，按已显示字符数切开。
  const reveal = args.props.reveal;
  const total = Array.from(element.text).length;
  const shown =
    reveal === undefined || !Number.isFinite(reveal) ? total : revealedChars(element.text, reveal);

  // 没写 runs 时走与 E-03 之前**逐字节一致**的分支：单段纯文本，不套任何 span
  if (element.runs === undefined) {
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

  const segments = textSegments(element);
  return (
    <div data-role="element-text" data-runs={segments.length} style={style}>
      {renderRuns(element, segments, shown)}
    </div>
  );
}

export const textRenderer = registerElementRenderer("text", renderText);
