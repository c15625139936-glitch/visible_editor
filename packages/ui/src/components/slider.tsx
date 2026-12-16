/**
 * Slider（T08-fix2）。
 *
 * `input[type=range]` + 一个数字回显，回显做在组件内部：调用方只给
 * `value / min / max / step / unit`，不必再自己拼一个 NumberInput 并对两个控件
 * 各写一遍 onChange——那正是"色板与文本框各存一份值"的翻版。
 *
 * 两条写入路径，两套时机（02 第 7 节控件映射表给 `number` / `slider` 定的口径：
 * 失焦时夹取，不实时夹取，避免输入中途被改）：
 * - 拖动 range：浏览器已经保证了区间与步进，`Number(value)` 原样交回，不实时夹；
 * - 编辑回显框：打字途中只留草稿，失焦才 `commitEchoOnBlur` 夹到 [min,max] 并对齐 step。
 * 打 `0.0` 想接 `0.05` 时若被实时对齐成 `0`，用户永远输不进小数——这就是不实时夹的原因。
 *
 * 拖动不抢焦点：回显只是 `value` 的派生显示，组件不主动挪焦点、也不因数值变化
 * 重建节点，焦点始终留在被拖的那个 range 上。
 *
 * 外观只用五族令牌：滑轨与拇指交给 `accent-color`（浏览器原生控件的强调色），
 * 尺寸靠 `--space-*` 组合，不新增 `--slider-*` 族。
 */
import { useState } from "react";
import type { ChangeEvent, CSSProperties, ReactNode } from "react";
import { controlClass, fieldStyle, fontSizeToken, resolveSize, type UiStateProps } from "./base";

export interface SliderProps extends UiStateProps {
  value: number;
  min: number;
  max: number;
  /** 步进；缺省 1。小数步进（0.001 / 0.01）靠它决定对齐精度 */
  step?: number | undefined;
  /** 单位后缀，只做显示，不进入值本身（`%` 不是数据的一部分） */
  unit?: string | undefined;
  onValueChange: (value: number) => void;
}

/** 区间与步进；`step` 已经定档，纯函数不再各自处理 undefined */
export interface RangeBounds {
  min: number;
  max: number;
  /** 假定 > 0：14 条 slider 字段里最小的是 0.001，传 0 或负数不在面板的取值范围内，不为此加守卫分支 */
  step: number;
}

const DEFAULT_STEP = 1;

/**
 * step 写了几个小数位。
 *
 * `String(0.001)` 是 `"0.001"` → 3。用它来收尾浮点噪声：
 * `0 + 3 * 0.1` 得到 `0.30000000000000004`，不对齐就回显一串没用的 4。
 * 科学计数法（`1e-7`）不在面板的取值范围内，不做处理。
 */
function stepDecimals(step: number): number {
  const text = String(step);
  const dot = text.indexOf(".");
  return dot === -1 ? 0 : text.length - dot - 1;
}

/**
 * 夹进区间并对齐到 step 网格（原点是 min，不是 0）。
 *
 * `min = 0.5 / step = 0.1` 时合法值是 0.5、0.6…，若拿 0 当原点就会偏到 0.4、0.6。
 * 面板里 min 常取 0，两种原点看不出差别，所以这条按定义写：以 min 起算。
 */
export function alignToStep(value: number, bounds: RangeBounds): number {
  const clamped = Math.min(bounds.max, Math.max(bounds.min, value));
  const steps = Math.round((clamped - bounds.min) / bounds.step);
  const snapped = bounds.min + steps * bounds.step;
  const decimals = stepDecimals(bounds.step);
  return decimals === 0 ? snapped : Number(snapped.toFixed(decimals));
}

/**
 * 回显框失焦时的全部决定：夹取 + 对齐，并回答"这次要不要写回"。
 *
 * 解析不了（空串、`"-"` 这种打了一半的串）退回 `current` 且 `changed: false`：
 * 清空后失焦若被写成 min，用户看到的是一次凭空改动。
 * 没变就不回调，否则"点一下又走开"也会把文档标脏。
 * "没变"比的是**对齐后**的值与 `current`：网格上根本不存在的历史值（步进取整前
 * 写下的、或别的控件写进来的）光聚焦就会被人拉回网格——那是真实变更，不算凭空标脏。
 * 与 `parseNumberInput` 一样，这条口径只住在组件模块里，index.ts 不导出。
 */
export function commitEchoOnBlur(
  raw: string,
  bounds: RangeBounds,
  current: number,
): { value: number; changed: boolean } {
  const parsed = Number(raw);
  if (raw.trim() === "" || !Number.isFinite(parsed)) return { value: current, changed: false };
  const next = alignToStep(parsed, bounds);
  return { value: next, changed: next !== current };
}

/** 回显框的宽度：数字 + 单位，全靠间距族组合，不开新令牌 */
const ECHO_WIDTH = "calc(var(--space-5) * 4)";

export function Slider(props: SliderProps): ReactNode {
  const { value, min, max, step, unit, onValueChange, disabled, invalid, size, id, name } = props;
  const ariaLabel = props["aria-label"];
  const ariaDescribedBy = props["aria-describedby"];
  const resolved = resolveSize(size);
  const isInvalid = invalid ?? false;
  const isDisabled = disabled ?? false;
  const bounds: RangeBounds = { min, max, step: step ?? DEFAULT_STEP };
  /** 回显框里正在输入的串；null 表示没有草稿，显示受控值 */
  const [draft, setDraft] = useState<string | null>(null);

  const rowStyle: CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    gap: "var(--space-2)",
    boxSizing: "border-box",
    minWidth: "calc(var(--space-5) * 8)",
  };

  const rangeStyle: CSSProperties = {
    boxSizing: "border-box",
    flex: "1 1 auto",
    minWidth: 0,
    margin: "var(--space-0)",
    fontFamily: "var(--font-family-ui)",
    fontSize: fontSizeToken(resolved),
    // 轨道与拇指的粗细/配色由 range.css 的伪元素规则接管（T07）；
    // accent-color 留作最后兜底：宿主忘了加载 range.css 时，至少滑块还能跟随主题变色
    accentColor: "var(--color-accent)",
    cursor: isDisabled ? "not-allowed" : "pointer",
  };

  const echoStyle: CSSProperties = {
    ...fieldStyle(resolved, isInvalid, isDisabled),
    flexShrink: 0,
    width: ECHO_WIDTH,
    textAlign: "right",
  };

  const unitStyle: CSSProperties = {
    flexShrink: 0,
    color: "var(--color-text-muted)",
    fontFamily: "var(--font-family-ui)",
    fontSize: "var(--font-size-sm)",
  };

  return (
    <div data-role="ui-slider" className={controlClass("slider", resolved)} style={rowStyle}>
      <input
        data-role="ui-slider-range"
        className="ui-range"
        type="range"
        id={id}
        name={name}
        value={value}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        aria-label={ariaLabel ?? "拖动调整"}
        aria-describedby={ariaDescribedBy}
        style={rangeStyle}
        onChange={(event: ChangeEvent<HTMLInputElement>) => {
          // 拖动这条路不夹取：range 自己就不会越界，实时夹只会跟用户抢方向盘
          onValueChange(Number(event.target.value));
        }}
      />
      <input
        data-role="ui-slider-echo"
        type="number"
        value={draft ?? String(value)}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        aria-label={unit !== undefined ? `数值（${unit}）` : "数值"}
        aria-invalid={isInvalid ? true : undefined}
        aria-describedby={ariaDescribedBy}
        style={echoStyle}
        onChange={(event: ChangeEvent<HTMLInputElement>) => {
          setDraft(event.target.value);
        }}
        onBlur={(event) => {
          const next = commitEchoOnBlur(event.target.value, bounds, value);
          setDraft(null);
          if (next.changed) onValueChange(next.value);
        }}
      />
      {unit === undefined ? null : (
        <span data-role="ui-slider-unit" aria-hidden="true" style={unitStyle}>
          {unit}
        </span>
      )}
    </div>
  );
}
