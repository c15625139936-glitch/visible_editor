/**
 * Color（T08-fix2）。
 *
 * 形态是"色板 + hex 文本框"两个原生控件共用**同一个受控值**，不是两个字段：
 * 拆开就会出现"色板显示红、文本框写着蓝"的两份真相。
 *
 * 校验只做一条：`isHexColor`。合法才回调，非法只留草稿——
 * 这不是把手伸进 schema（20 号规则说 zod 是唯一校验层），而是因为
 * `input[type=text]` 里任何字符串都进得来，原样写回就是把脏数据塞进文档；
 * schema 那道 `HexColor` 仍在保存前兜底，两边是同一条正则的两次出现，
 * 不是两套规则。
 *
 * 唯一的不一致：schema 的 `HexColor` 还收八位（带 alpha）形式，本原语按任务书
 * 只认三位 / 六位。后果是文档里已存的带 alpha 色值在面板里读得到、改不动
 * （一改就非法，失焦即回退）。当前四份 spec 的不透明度走 `opacity` 滑杆，
 * 全仓没有一个八位字面量；要不要放宽由 T07 与面板需求定，不在这里悄悄改值域。
 *
 * 文本框的"正在输入"与"已提交"必须分开：一个 `#` 后面只打了一位数字的途中，
 * 既不能把这一位写回文档，也不能被强行补成六位全写——那会让用户
 * 看见自己在打的东西凭空变化。失焦即丢弃草稿，屏幕上的文字回到 `value`（上一个合法值）。
 *
 * 色值一律 `var(--color-*)`，本文件不出现色值字面量；非法值喂给原生色板时
 * 传空串，让浏览器画它自己的默认格子，组件不替用户编一个颜色。
 */
import { useState } from "react";
import type { ChangeEvent, CSSProperties, ReactNode } from "react";
import { controlClass, fieldStyle, resolveSize, type UiSize, type UiStateProps } from "./base";

export interface ColorProps extends UiStateProps {
  /** 受控色值：`#rgb` 或 `#rrggbb` */
  value: string;
  /** 只在参数是合法 hex 时被调用 */
  onValueChange: (value: string) => void;
}

/** 比 schema 的 HexColor 少一档：不含八位（带 alpha）形式，理由见文件头 */
const HEX_PATTERN = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

/** 是不是面板可以写进文档的色值。只认 `#rgb` / `#rrggbb`，其余一律 false */
export function isHexColor(raw: string): boolean {
  return HEX_PATTERN.test(raw);
}

/**
 * 原生 `input[type=color]` 只吃 6 位，`#rgb` 就地展开。
 *
 * 这只影响色板格子**显示**什么，不改写回文档的值——用户填三位缩写，
 * 存下来的仍是那三位缩写，不会被补成六位。
 * 非法值返回空串：浏览器会退回它自己的默认格子，组件里没有色值字面量可拿来编一个假颜色。
 */
export function toColorInputValue(raw: string): string {
  if (!isHexColor(raw)) return "";
  if (raw.length === 7) return raw;
  const r = raw.charAt(1);
  const g = raw.charAt(2);
  const b = raw.charAt(3);
  return `#${r}${r}${g}${g}${b}${b}`;
}

/**
 * 文本框的一次输入 → 新草稿 + 要写回的值（`null` 表示不写）。
 *
 * 单独成函数是为了把"草稿留着、脏数据不出去"这条最容易写反的规则放进 Node 里断言；
 * index.ts 不导出它，与 `parseNumberInput` 同一个待遇。
 */
export function onHexTextInput(raw: string): { draft: string; commit: string | null } {
  return { draft: raw, commit: isHexColor(raw) ? raw : null };
}

/** 色板格子与文本框的尺寸档：全部由 --space-* / --radius-* 组合，不新增令牌 */
const SWATCH_SIZE: Record<UiSize, string> = {
  sm: "calc(var(--space-4) + var(--space-3))",
  md: "calc(var(--space-5) + var(--space-3))",
};

const TEXT_WIDTH: Record<UiSize, string> = {
  sm: "calc(var(--space-5) * 3)",
  md: "calc(var(--space-5) * 4)",
};

export function Color(props: ColorProps): ReactNode {
  const { value, onValueChange, disabled, invalid, size, id, name } = props;
  const ariaLabel = props["aria-label"];
  const ariaDescribedBy = props["aria-describedby"];
  const resolved = resolveSize(size);
  const isInvalid = invalid ?? false;
  const isDisabled = disabled ?? false;
  /** 文本框里正在输入的串；null 表示没有草稿，显示受控值 */
  const [draft, setDraft] = useState<string | null>(null);

  const rowStyle: CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    gap: "var(--space-2)",
    boxSizing: "border-box",
  };

  const swatchStyle: CSSProperties = {
    boxSizing: "border-box",
    flexShrink: 0,
    width: SWATCH_SIZE[resolved],
    height: SWATCH_SIZE[resolved],
    padding: "var(--space-1)",
    backgroundColor: "var(--color-bg)",
    borderStyle: "solid",
    borderWidth: "var(--border-width)",
    borderColor: isInvalid ? "var(--color-border-invalid)" : "var(--color-border)",
    borderRadius: "var(--radius-md)",
    cursor: isDisabled ? "not-allowed" : "pointer",
  };

  const textStyle: CSSProperties = {
    ...fieldStyle(resolved, isInvalid, isDisabled),
    flexShrink: 0,
    width: TEXT_WIDTH[resolved],
  };

  /** 两个控件共用一条出口：非法值不出去（色板只会产出合法值，这道闸对它只是走个过场） */
  function write(raw: string): void {
    const committed = onHexTextInput(raw).commit;
    if (committed !== null) onValueChange(committed);
  }

  return (
    <div data-role="ui-color" className={controlClass("color", resolved)} style={rowStyle}>
      <input
        data-role="ui-color-swatch"
        type="color"
        id={id}
        name={name}
        // 色板跟着"已提交"的值走，不跟草稿：打字途中格子不该乱跳
        value={toColorInputValue(value)}
        disabled={disabled}
        aria-label={ariaLabel ?? "选择颜色"}
        aria-describedby={ariaDescribedBy}
        style={swatchStyle}
        onChange={(event: ChangeEvent<HTMLInputElement>) => {
          write(event.target.value);
        }}
      />
      <input
        data-role="ui-color-text"
        type="text"
        spellCheck={false}
        value={draft ?? value}
        disabled={disabled}
        aria-label={ariaLabel ?? "色值（#rrggbb）"}
        aria-invalid={isInvalid ? true : undefined}
        aria-describedby={ariaDescribedBy}
        style={textStyle}
        onChange={(event: ChangeEvent<HTMLInputElement>) => {
          const raw = event.target.value;
          // 草稿无条件留着（非法值也得让用户接着打），写回却只发生在合法的那一次
          setDraft(raw);
          write(raw);
        }}
        // 草稿丢弃，文字回到受控值。非法值从没写出去，所以这里不需要"回滚文档"
        onBlur={() => {
          setDraft(null);
        }}
      />
    </div>
  );
}
