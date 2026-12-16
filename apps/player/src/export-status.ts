/**
 * 导出进度的可读口径（T37-c）。面板原本把 `phase` 原样打出，
 * 读者只能看到 `export=encoding`，看不出"进度到哪儿、丢了几帧、为什么停"。
 *
 * 三条纪律：
 * - 前缀 `export=` 永远保留，值仍是 `ExportPhase` 原文——e2e 与截图靠它认阶段；
 *   可读的部分只追加在后面（`pct` / `dropped` / `reason`），不改已有字段语义；
 * - `framesTotal <= 0` 时进度按 0 算，不产出 `NaN%`（begin 之前 framesTotal 可能是 0）；
 * - `reason` 只在非 null 时追加，`reason=none` 这类占位不写进面板。
 */
import type { ExportProgress } from "@repo/renderer";

/** 已编码帧占规划帧的百分比，0–100 的整数；规划为 0 时取 0 */
export function exportProgressPercent(progress: ExportProgress): number {
  if (progress.framesTotal <= 0) return 0;
  return Math.round((progress.framesEncoded / progress.framesTotal) * 100);
}

/** `player-export-progress` 的整行文案 */
export function exportProgressText(progress: ExportProgress | null, exporting: boolean): string {
  if (progress === null) return `export=${exporting ? "starting" : "idle"}`;

  const parts = [
    `export=${progress.phase}`,
    `${String(progress.framesEncoded)}/${String(progress.framesTotal)}`,
    `${String(progress.elapsedMs)}ms`,
    `pct=${String(exportProgressPercent(progress))}`,
    `dropped=${String(progress.framesDropped)}`,
  ];
  if (progress.reason !== null) parts.push(`reason=${progress.reason}`);
  return parts.join(" ");
}
