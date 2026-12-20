/**
 * 文字富文本区（E-03）：6 个样式预置 + 分段编辑。
 *
 * 为什么分段用**列表**而不是"在文字里拉选再加粗"：整段文字只有一个
 * `<textarea data-role="ui-textarea">`（属性面板的通用控件），从它身上拿到选区需要
 * 跨组件读 DOM 的 selectionStart，且一改字偏移就全废。列表把 `runs` 直接摊开——
 * 每段一行、行内三个开关，改哪段就是哪段，撤销一步回一格。
 *
 * 整段纯文本（`text`）与分段（`runs`）的关系写在 schema 里：`text` 是 `runs` 的拼接，
 * 由 `text.runs` 命令一次写入。所以这里**只发 text.runs**，绝不直接写 text。
 */
import { useEffect, useState } from "react";
import type { ChangeEvent, CSSProperties, ReactNode } from "react";
import type { TextElement, TextRun } from "@repo/schema";
import { useEditor } from "./app-provider.tsx";
import { TEXT_PRESETS, planPresetCommands } from "./text-presets.ts";

const SECTION_STYLE: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: "var(--space-2)",
  paddingBottom: "var(--space-3)",
  marginBottom: "var(--space-3)",
  borderBottom: "var(--border-width) solid var(--color-border)",
};

const HINT_STYLE: CSSProperties = {
  color: "var(--color-text-muted)",
  fontFamily: "var(--font-family-ui)",
  fontSize: "12px",
  lineHeight: 1.5,
  margin: 0,
};

const BUTTON_STYLE: CSSProperties = {
  border: "var(--border-width) solid var(--color-border)",
  borderRadius: "4px",
  padding: "2px 8px",
  background: "transparent",
  font: "inherit",
  cursor: "pointer",
};

/** 分段开关：`on` 为真时写字面量 true，关掉时**删键**（等价形态只留一种，幂等才好判） */
function withMark(run: TextRun, key: "bold" | "italic" | "underline", on: boolean): TextRun {
  const { [key]: _dropped, ...rest } = run;
  return on ? { ...rest, [key]: true } : rest;
}

/** 一行的草稿：输入过程中不提交，失焦/回车才发命令（每敲一个字都进历史会很糟） */
function RunRow(props: {
  readonly index: number;
  readonly run: TextRun;
  readonly fallbackColor: string;
  readonly removable: boolean;
  readonly onText: (index: number, text: string) => void;
  readonly onToggle: (index: number, key: "bold" | "italic" | "underline") => void;
  readonly onColor: (index: number, color: string) => void;
  readonly onRemove: (index: number) => void;
}): ReactNode {
  const { index, run, fallbackColor, removable } = props;
  const [draft, setDraft] = useState(run.text);
  useEffect(() => {
    setDraft(run.text);
  }, [run.text]);

  const commit = (): void => {
    // 空段在 schema 里非法（min 1），撤销回到原文字，不做"悄悄删掉这一段"
    if (draft === run.text) return;
    if (draft.trim() === "") {
      setDraft(run.text);
      return;
    }
    props.onText(index, draft);
  };

  return (
    <div data-role="text-run" data-run-index={index} style={{ display: "flex", gap: "4px", alignItems: "center" }}>
      <input
        data-role="text-run-text"
        value={draft}
        aria-label={`第 ${String(index + 1)} 段文字`}
        onChange={(event: ChangeEvent<HTMLInputElement>) => {
          setDraft(event.target.value);
        }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
        }}
        style={{
          flex: 1,
          minWidth: 0,
          font: "inherit",
          padding: "2px 4px",
          border: "var(--border-width) solid var(--color-border)",
          borderRadius: "4px",
          background: "transparent",
          color: "inherit",
        }}
      />
      <button
        type="button"
        data-role="text-run-bold"
        data-on={run.bold === true ? "true" : "false"}
        title="这一段加粗"
        onClick={() => {
          props.onToggle(index, "bold");
        }}
        style={{ ...BUTTON_STYLE, fontWeight: 700 }}
      >
        B
      </button>
      <button
        type="button"
        data-role="text-run-italic"
        data-on={run.italic === true ? "true" : "false"}
        title="这一段斜体"
        onClick={() => {
          props.onToggle(index, "italic");
        }}
        style={{ ...BUTTON_STYLE, fontStyle: "italic" }}
      >
        I
      </button>
      <button
        type="button"
        data-role="text-run-underline"
        data-on={run.underline === true ? "true" : "false"}
        title="这一段下划线"
        onClick={() => {
          props.onToggle(index, "underline");
        }}
        style={{ ...BUTTON_STYLE, textDecoration: "underline" }}
      >
        U
      </button>
      <input
        type="color"
        data-role="text-run-color"
        aria-label={`第 ${String(index + 1)} 段颜色`}
        value={run.color ?? fallbackColor}
        onChange={(event) => {
          props.onColor(index, event.target.value);
        }}
        style={{ width: "28px", height: "24px", padding: 0, border: "none", background: "transparent" }}
      />
      <button
        type="button"
        data-role="text-run-remove"
        title={removable ? "删掉这一段" : "只剩一段：点这里等于清除分段格式"}
        onClick={() => {
          props.onRemove(index);
        }}
        style={BUTTON_STYLE}
      >
        {removable ? "删" : "清"}
      </button>
    </div>
  );
}

export function TextRichSection(props: { readonly element: TextElement }): ReactNode {
  const { element } = props;
  const { scene, applyDocCommands } = useEditor();

  const commitRuns = (runs: TextRun[] | null): void => {
    applyDocCommands(
      [{ kind: "text.runs", sceneId: scene.id, elementId: element.id, runs }],
      "text.runs",
    );
  };

  /** 当前行视图：没有 runs 时把整段文字当成唯一一段（用户点开关时才真的落成分段） */
  const rows: readonly TextRun[] = element.runs ?? [{ text: element.text }];

  const write = (next: TextRun[]): void => {
    // 拼出来是空的（例如唯一一段被删成空串）就不发：schema 拒，用户只会看到报错条
    if (next.length === 0) {
      commitRuns(null);
      return;
    }
    commitRuns(next);
  };

  return (
    <section data-role="text-rich" style={SECTION_STYLE}>
      <span style={{ fontSize: "12px", color: "var(--color-text-muted)" }}>文字样式</span>
      <div data-role="text-presets" style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-1, 4px)" }}>
        {TEXT_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            data-role="text-preset"
            data-preset={preset.id}
            title={`${preset.hint}（只改字号/字重/行高/字距/颜色，不动对齐与位置）`}
            onClick={() => {
              const commands = planPresetCommands(scene.id, element, preset);
              // 空数组 = 已经是这套样式，别压历史
              if (commands.length === 0) return;
              applyDocCommands(commands, `文字样式·${preset.label}`);
            }}
            style={BUTTON_STYLE}
          >
            {preset.label}
          </button>
        ))}
      </div>

      <span style={{ fontSize: "12px", color: "var(--color-text-muted)" }}>分段（富文本）</span>
      <p data-role="text-runs-hint" style={HINT_STYLE}>
        {element.runs === undefined
          ? "整段一种样式。点下面的 B / I / U 会把整段拆成分段，之后可逐段设置。"
          : `共 ${String(element.runs.length)} 段。下方的「文字内容」是整段纯文本，改动会清空分段格式。`}
      </p>
      {rows.map((run, index) => (
        <RunRow
          key={index}
          index={index}
          run={run}
          fallbackColor={element.style.color}
          removable={rows.length > 1}
          onText={(at, text) => {
            const next = rows.map((item, i) => (i === at ? { ...item, text } : { ...item }));
            write(next);
          }}
          onToggle={(at, key) => {
            const next = rows.map((item, i) =>
              i === at ? withMark(item, key, item[key] !== true) : { ...item },
            );
            write(next);
          }}
          onColor={(at, color) => {
            const next = rows.map((item, i) => (i === at ? { ...item, color } : { ...item }));
            write(next);
          }}
          onRemove={(at) => {
            const next = rows.filter((_item, i) => i !== at).map((item) => ({ ...item }));
            write(next);
          }}
        />
      ))}
      <div style={{ display: "flex", gap: "var(--space-2)" }}>
        <button
          type="button"
          data-role="text-run-add"
          title="在末尾加一段（默认「新段落」，可以直接改字）"
          onClick={() => {
            write([...rows.map((item) => ({ ...item })), { text: "新段落" }]);
          }}
          style={BUTTON_STYLE}
        >
          ＋ 分段
        </button>
        {element.runs === undefined ? null : (
          <button
            type="button"
            data-role="text-runs-clear"
            title="回到整段一种样式（文字不变）"
            onClick={() => {
              commitRuns(null);
            }}
            style={BUTTON_STYLE}
          >
            清除分段
          </button>
        )}
      </div>
    </section>
  );
}
