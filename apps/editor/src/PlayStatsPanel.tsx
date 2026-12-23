/**
 * `P-08` 访问统计面板（顶栏）。
 *
 * 只画三个数字 + 一张跳出分布：PRD 要的就是"播放次数 / 平均观看时长 / 场景跳出分布"，
 * 多画的每一个指标都要有人维护口径，而口径本身还没稳定到值得做仪表盘。
 *
 * 三个取舍：
 * ① **点开才拉数据**：统计是一次 Edge Function 往返 + service role 聚合，每次进编辑器
 *    都拉一遍是白花一次请求（而多数时候作者不看这个）。
 * ② **失败要说清是谁拒绝的**：401（令牌失效）/ 404（不是你的分享）/ 网络不可达
 *    三种下一步完全不同，混成一句"加载失败"等于把排查成本丢给用户。
 * ③ **没有会话时给一句人话**，不显示 0 条柱子——空图和"服务挂了"在界面上长得一样。
 *
 * 时间窗（全部 / 最近 7 天）为什么是两个按钮而不是一个下拉：只有两个值，下拉要点两下，
 * 而作者看统计的动作就是"全量看一眼，再切近 7 天看还活着没"，两个按钮一次点击直达。
 * 切换＝重新请求（窗口由服务端过滤），所以切换期间保留旧数字、只在下面显示"正在取…"，
 * 不整块清空——清空会让"切过去了但没数据"和"正在加载"看起来一样。
 */
import { useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import type { DataResult } from "@repo/data";
import type { PlayStats } from "./play-stats.ts";

const PANEL_STYLE: CSSProperties = {
  position: "absolute",
  top: "100%",
  right: 0,
  zIndex: 30,
  width: "min(360px, 90vw)",
  marginTop: "var(--space-2)",
  padding: "var(--space-3)",
  border: "var(--border-width) solid var(--color-border)",
  borderRadius: "var(--radius-md, 6px)",
  backgroundColor: "var(--color-bg-surface)",
  color: "var(--color-text)",
  fontSize: "var(--font-size-sm)",
  lineHeight: 1.6,
  boxShadow: "0 6px 24px rgba(0, 0, 0, 0.12)",
};

const MUTED: CSSProperties = { color: "var(--color-text-muted)" };

/** 毫秒 → "12.3s"；不足 1 秒直接给毫秒，避免出现 "0.0s" 这种看不出量级的东西 */
export function durationLabel(ms: number): string {
  if (ms < 1000) return `${String(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

/** 可选的窗口（天）。`null` = 全部时间 */
const WINDOWS: readonly { readonly days: number | null; readonly label: string }[] = [
  { days: null, label: "全部" },
  { days: 7, label: "最近 7 天" },
];

export function PlayStatsPanel(props: {
  readonly token: string;
  readonly load: (token: string, days: number | null) => Promise<DataResult<PlayStats>>;
}): ReactNode {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [days, setDays] = useState<number | null>(null);
  const [stats, setStats] = useState<PlayStats | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = (window: number | null): void => {
    setBusy(true);
    setError(null);
    void props.load(props.token, window).then((result) => {
      setBusy(false);
      if (result.ok) {
        setStats(result.data);
        return;
      }
      setStats(null);
      setError(result.error.message);
    });
  };

  return (
    <span style={{ position: "relative" }}>
      <button
        type="button"
        data-role="play-stats-toggle"
        style={{ ...MUTED, cursor: "pointer", border: "none", background: "transparent", font: "inherit", padding: 0 }}
        onClick={() => {
          const next = !open;
          setOpen(next);
          // 每次打开都重拉：统计是"现在是多少"，缓存一份旧的比不显示更误导
          if (next) load(days);
        }}
      >
        访问统计
      </button>
      {!open ? null : (
        <div data-role="play-stats-panel" style={PANEL_STYLE}>
          <div style={{ display: "flex", gap: "var(--space-2)", marginBottom: "var(--space-2)" }}>
            {WINDOWS.map((item) => {
              const active = item.days === days;
              return (
                <button
                  key={item.label}
                  type="button"
                  data-role="play-stats-window"
                  data-days={item.days === null ? "all" : String(item.days)}
                  data-active={active ? "true" : "false"}
                  style={{
                    cursor: "pointer",
                    font: "inherit",
                    fontSize: "var(--font-size-xs, 12px)",
                    padding: "0 var(--space-2)",
                    borderRadius: "var(--radius-sm, 3px)",
                    border: "var(--border-width) solid var(--color-border)",
                    background: active ? "var(--color-accent)" : "transparent",
                    color: active ? "var(--color-bg-surface)" : "inherit",
                  }}
                  onClick={() => {
                    if (item.days === days) return;
                    setDays(item.days);
                    load(item.days);
                  }}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
          {busy ? <div data-role="play-stats-loading">正在取统计…</div> : null}
          {error === null ? null : (
            <div data-role="play-stats-error" style={{ color: "var(--color-danger, #b42318)" }}>
              {error}
            </div>
          )}
          {stats === null ? null : stats.sessions === 0 ? (
            <div data-role="play-stats-empty" style={MUTED}>
              {days === null
                ? "还没有播放记录：把链接发出去，第一条记录会在有人打开播放页时出现。"
                : `最近 ${String(days)} 天没有播放记录（全量数据仍在，切回「全部」可看）`}
            </div>
          ) : (
            <>
              <div data-role="play-stats-sessions">播放次数 {String(stats.sessions)}（按会话计）</div>
              <div data-role="play-stats-avg">平均观看 {durationLabel(stats.avgWatchedMs)}</div>
              <div data-role="play-stats-finished">
                看到结尾 {String(stats.finishedSessions)}/{String(stats.sessions)}
                {`（${String(Math.round((stats.finishedSessions / stats.sessions) * 100))}%）`}
                {stats.avgSceneCount > 0 ? ` · 平均 ${String(stats.avgSceneCount)} 幕` : ""}
              </div>
              <div style={{ marginTop: "var(--space-2)" }}>从第几幕离开</div>
              {stats.buckets.map((bucket) => {
                const max = Math.max(...stats.buckets.map((item) => item.count), 1);
                return (
                  <div
                    key={bucket.scene}
                    data-role="play-stats-bucket"
                    style={{ display: "flex", alignItems: "center", gap: "var(--space-2)" }}
                  >
                    <span style={{ ...MUTED, width: "4.5em" }}>第 {String(bucket.scene + 1)} 幕</span>
                    <span
                      style={{
                        flex: "0 0 auto",
                        height: 8,
                        width: `${String(Math.round((bucket.count / max) * 100))}%`,
                        maxWidth: "70%",
                        backgroundColor: "var(--color-accent)",
                        borderRadius: 2,
                      }}
                    />
                    <span style={MUTED}>{String(bucket.count)}</span>
                  </div>
                );
              })}
              {stats.truncated ? (
                <div data-role="play-stats-truncated" style={MUTED}>
                  记录很多，只统计了最近的一批（更早的会话仍在库里）
                </div>
              ) : null}
            </>
          )}
        </div>
      )}
    </span>
  );
}
