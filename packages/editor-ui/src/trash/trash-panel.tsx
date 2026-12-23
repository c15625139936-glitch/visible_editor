/**
 * 回收站面板（T42-b）。
 *
 * 与 `VersionHistory` 同构：只做展示 + 回调，不认识 store、不认识 DataApi。清单、当前时刻、
 * 保留期都由宿主传入 —— 组件内部不读墙钟，Node 里 `renderToStaticMarkup` 才能钉出稳定文案。
 *
 * 一处刻意取舍：面板只提供「恢复」，不提供「删除」。回收站是**跨项目**的全局清单，而编辑器
 * 一次只打开一个项目；「移到回收站」是顶栏针对当前项目的动作（带二次确认），放这里会让
 * 「删谁」变得含糊。
 */
import type { CSSProperties, ReactNode } from "react";

const DAY_MS = 24 * 60 * 60 * 1000;

/** 面板只认这三个字段，宿主从 `listTrashedProjects()` 的返回值映射过来即可。 */
export interface TrashPanelItem {
  readonly projectId: string;
  readonly name: string;
  readonly deletedAtMs: number;
}

/** 剩余天数文案：不依赖 locale，`已到期` 是终态（等待清理任务）。 */
export function formatTrashRemaining(
  deletedAtMs: number,
  nowMs: number,
  retentionMs: number,
): string {
  const remainingMs = retentionMs - (nowMs - deletedAtMs);
  if (remainingMs <= 0) return "已到期，等待清理";
  return `还剩 ${Math.ceil(remainingMs / DAY_MS)} 天`;
}

const OVERLAY_STYLE: CSSProperties = {
  position: "fixed",
  inset: 0,
  display: "grid",
  placeItems: "center",
  background: "rgba(15, 23, 42, 0.45)",
  zIndex: 30,
};

const PANEL_STYLE: CSSProperties = {
  display: "grid",
  gap: 10,
  width: "min(560px, 92vw)",
  maxHeight: "76vh",
  overflow: "auto",
  padding: 16,
  borderRadius: 10,
  background: "var(--color-bg-raised)",
  boxShadow: "0 8px 32px rgba(0, 0, 0, 0.24)",
  fontFamily: "var(--font-family-ui)",
};

const HEAD_STYLE: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 12,
};

const ROW_STYLE: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "1fr auto auto",
  alignItems: "center",
  gap: 10,
  padding: "6px 8px",
  border: "1px solid var(--color-border)",
  borderRadius: 6,
};

const MUTED_STYLE: CSSProperties = {
  color: "var(--color-text-muted, #64748B)",
  fontSize: 12,
};

const BUTTON_STYLE: CSSProperties = {
  border: "1px solid var(--color-border)",
  borderRadius: 4,
  background: "transparent",
  padding: "2px 8px",
  font: "inherit",
  fontSize: 12,
  cursor: "pointer",
};

const ERROR_STYLE: CSSProperties = {
  padding: "6px 8px",
  borderRadius: 6,
  background: "var(--color-bg-danger-soft)",
  color: "#B91C1C",
  fontSize: 12,
};

export interface TrashPanelProps {
  readonly items: readonly TrashPanelItem[];
  readonly nowMs: number;
  /** 保留期（毫秒），由宿主从 `TRASH_RETENTION_MS` 传入；组件不重复定义常数 */
  readonly retentionMs: number;
  /** 读取或恢复中：按钮一律禁用，避免连点产生两次恢复 */
  readonly busy?: boolean | undefined;
  readonly error?: string | null | undefined;
  readonly onRestore: (projectId: string) => void;
  readonly onClose: () => void;
}

export function TrashPanel(props: TrashPanelProps): ReactNode {
  const { items, nowMs, retentionMs, busy = false, error, onRestore, onClose } = props;
  return (
    <div data-role="trash" style={OVERLAY_STYLE}>
      <div data-role="trash-panel" style={PANEL_STYLE}>
        <div style={HEAD_STYLE}>
          <strong>回收站</strong>
          <span data-role="trash-retention-note" style={MUTED_STYLE}>
            删除后保留 {Math.round(retentionMs / DAY_MS)} 天
          </span>
          <button type="button" data-role="trash-close" style={BUTTON_STYLE} onClick={onClose}>
            关闭
          </button>
        </div>
        {items.length === 0 ? (
          <div data-role="trash-empty" style={MUTED_STYLE}>
            {busy ? "正在读取回收站…" : "回收站是空的（删除的项目会先在这里停留几天）"}
          </div>
        ) : (
          items.map((item) => (
            <div
              key={item.projectId}
              data-role="trash-row"
              data-project-id={item.projectId}
              data-deleted-at={item.deletedAtMs}
              style={ROW_STYLE}
            >
              <span data-role="trash-row-name">{item.name}</span>
              <span data-role="trash-row-remaining" style={MUTED_STYLE}>
                {formatTrashRemaining(item.deletedAtMs, nowMs, retentionMs)}
              </span>
              <button
                type="button"
                data-role="trash-restore"
                data-restore-project={item.projectId}
                disabled={busy}
                style={BUTTON_STYLE}
                onClick={() => {
                  onRestore(item.projectId);
                }}
              >
                恢复
              </button>
            </div>
          ))
        )}
        {error === undefined || error === null ? null : (
          <div data-role="trash-error" style={ERROR_STYLE}>
            {error}
          </div>
        )}
      </div>
    </div>
  );
}
