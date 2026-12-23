/**
 * 版本历史面板（T41-b）。
 *
 * 只做「展示 + 回调」：不认识 store、不认识 DataApi。清单由宿主查好传进来，回滚动作也由
 * 宿主执行 —— 这样组件能在 Node 里用 `renderToStaticMarkup` 钉住形状（仓库不引 jsdom），
 * 点击与真实回滚归 apps/editor 的 jsdom 用例。
 *
 * 「当前」那一行不给回滚按钮：回滚到当前版本等价于一次空写入（`expectedVersion+1`
 * 会白白多推一个版本号），把入口去掉比事后拦更省事。
 */
import type { CSSProperties, ReactNode } from "react";

/** 面板只认这两个字段，与 `DocVersionSummary` 结构一致；不在包内 import data 类型，避免多一条依赖。 */
export interface VersionHistoryItem {
  readonly version: number;
  readonly createdAtMs: number;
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
  gridTemplateColumns: "56px 1fr auto",
  alignItems: "center",
  gap: 10,
  padding: "6px 8px",
  border: "1px solid var(--color-border)",
  borderRadius: 6,
};

const VERSION_STYLE: CSSProperties = {
  fontVariantNumeric: "tabular-nums",
  fontWeight: 600,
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

/** 稳定且不依赖 locale 的时间格式：`2026-12-16 01:25:31`，测试不去断言它。 */
export function formatVersionTime(ms: number): string {
  const date = new Date(ms);
  const pad = (value: number): string => (value < 10 ? `0${value}` : `${value}`);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(
    date.getMinutes(),
  )}:${pad(date.getSeconds())}`;
}

export interface VersionHistoryProps {
  readonly items: readonly VersionHistoryItem[];
  readonly currentVersion: number;
  /** 读取或回滚中：按钮一律禁用，避免连点产生两次回滚 */
  readonly busy?: boolean | undefined;
  /** 失败原因（冲突 / 网络）；有值就显示在面板底部 */
  readonly error?: string | null | undefined;
  readonly onRollback: (version: number) => void;
  readonly onClose: () => void;
}

export function VersionHistory(props: VersionHistoryProps): ReactNode {
  const { items, currentVersion, busy = false, error, onRollback, onClose } = props;
  return (
    <div data-role="version-history" style={OVERLAY_STYLE}>
      <div data-role="version-history-panel" style={PANEL_STYLE}>
        <div style={HEAD_STYLE}>
          <strong>版本历史</strong>
          <span data-role="version-history-current" style={MUTED_STYLE}>
            当前 v{currentVersion}
          </span>
          <button type="button" data-role="version-history-close" style={BUTTON_STYLE} onClick={onClose}>
            关闭
          </button>
        </div>
        {items.length === 0 ? (
          <span data-role="version-history-empty" style={MUTED_STYLE}>
            {busy ? "正在读取历史…" : "还没有历史版本（每次保存都会留一份快照）"}
          </span>
        ) : (
          items.map((item) => {
            const isCurrent = item.version === currentVersion;
            return (
              <div
                key={item.version}
                data-role="version-row"
                data-version={item.version}
                data-current={isCurrent ? "true" : "false"}
                data-created-at={item.createdAtMs}
                style={ROW_STYLE}
              >
                <span data-role="version-number" style={VERSION_STYLE}>
                  v{item.version}
                </span>
                <span style={MUTED_STYLE}>{formatVersionTime(item.createdAtMs)}</span>
                {isCurrent ? (
                  <span data-role="version-tag-current" style={MUTED_STYLE}>
                    当前
                  </span>
                ) : (
                  <button
                    type="button"
                    data-role="version-rollback"
                    data-rollback-version={item.version}
                    style={{ ...BUTTON_STYLE, cursor: busy ? "default" : "pointer" }}
                    disabled={busy}
                    onClick={() => {
                      onRollback(item.version);
                    }}
                  >
                    回滚到这里
                  </button>
                )}
              </div>
            );
          })
        )}
        {error === null || error === undefined ? null : (
          <div data-role="version-history-error" style={ERROR_STYLE}>
            {error}
          </div>
        )}
      </div>
    </div>
  );
}
