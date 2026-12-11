/**
 * 播放页（T33）：同一份 doc 的「演示 / 影片」两种播法。
 *
 * 时间只有一个来源：`createClock`。本文件不累加 t、不读时刻自己算位置——
 * rAF 只决定「什么时候重画」，画到哪儿永远问 `clock.now()`（§1.2）。
 * 画面由 `SceneRenderer` 直挂产出，**绝不走 `renderToCanvas`**：那是导出通路，
 * 走它会把 P5（播放页 vs 导出帧）抹成同一个数。
 *
 * 两种模式共用同一个 t，切换**不 seek、不重置**（硬要求 2）。
 */
import { clampSeekMs } from "./seek";
import { useEffect, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { createClock, locateFrame, resolveScene } from "@repo/engine";
import type { Clock } from "@repo/engine";
import type { Doc } from "@repo/schema";
import type { ExportProgress } from "@repo/renderer";
import { SceneRenderer, ExportCancelledError, exportVideo, planFrames } from "@repo/renderer";
import type { DocResult } from "./doc-source.ts";

type Mode = "present" | "film";

const SHELL_STYLE: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 8,
  height: "100vh",
  boxSizing: "border-box",
  padding: 8,
  fontFamily: "system-ui, sans-serif",
  fontSize: 13,
};
const BAR_STYLE: CSSProperties = { display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" };
const STAGE_STYLE: CSSProperties = {
  flex: 1,
  minHeight: 0,
  overflow: "auto",
  display: "flex",
  justifyContent: "center",
  alignItems: "flex-start",
};
const ERROR_STYLE: CSSProperties = { padding: 16, fontFamily: "system-ui, sans-serif" };
const PRE_STYLE: CSSProperties = { whiteSpace: "pre-wrap" };

const EXPORT_FPS = 30;
const EXPORT_BITRATE = 2_000_000;
const RATES = [0.5, 1, 1.5, 2] as const;
const monotonic = (): number => performance.now();

interface AppProps {
  readonly docResult: DocResult;
  /** `?t=` 起始毫秒，供判据精确定格；缺省 0 */
  readonly startMs?: number | undefined;
}

export function App({ docResult, startMs = 0 }: AppProps): ReactNode {
  if (!docResult.ok) {
    return (
      <div data-role="player-error" style={ERROR_STYLE}>
        <strong>播放页打不开这份文档</strong>
        <pre style={PRE_STYLE}>{docResult.message}</pre>
      </div>
    );
  }
  return <Player doc={docResult.doc} startMs={startMs} />;
}

function Player({ doc, startMs }: { readonly doc: Doc; readonly startMs: number }): ReactNode {
  const totalMs = doc.scenes.reduce((sum, scene) => sum + scene.duration, 0);
  const maxMs = Math.max(totalMs - 1, 0);

  const clockRef = useRef<Clock | null>(null);
  if (clockRef.current === null) {
    // 全仓唯一一处单调时钟源：时钟与导出调度器共用同一个 now
    clockRef.current = createClock({ monotonic });
    clockRef.current.seek(startMs);
  }
  const clock = clockRef.current;

  const [mode, setMode] = useState<Mode>("present");
  const [t, setT] = useState(startMs);
  const [playing, setPlaying] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const [exportLine, setExportLine] = useState("");
  const [rate, setRate] = useState(1);
  const shellRef = useRef<HTMLDivElement | null>(null);
  const changeRate = (value: number): void => { clockRef.current?.setRate(value); setRate(value); };
  const toggleFullscreen = (): void => { if (document.fullscreenElement !== null) { void document.exitFullscreen(); return; } void shellRef.current?.requestFullscreen(); };
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const tick = (): void => {
      const nowMs = clock.now();
      if (nowMs >= totalMs) {
        setT(totalMs - 1);
        clock.pause();
        setPlaying(false);
        return;
      }
      setT(nowMs);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
    };
  }, [playing, clock, totalMs]);

  const sceneStarts: number[] = [];
  let cursor = 0;
  for (const scene of doc.scenes) {
    sceneStarts.push(cursor);
    cursor += scene.duration;
  }

  const clampedT = Math.min(t, totalMs - 1);
  const frame = locateFrame(doc, clampedT);
  const scene = frame === null ? undefined : doc.scenes[frame.sceneIndex];
  if (frame === null || scene === undefined) {
    return (
      <div data-role="player-error" style={ERROR_STYLE}>
        {`定位不到帧：t=${t}，作品总长=${totalMs}ms`}
      </div>
    );
  }

  const snapshot = resolveScene(scene, frame.localT);
  const visibleCount = snapshot.elements.filter((item) => item.visible).length;

  const play = (): void => {
    clock.play();
    setPlaying(true);
  };
  const pause = (): void => {
    clock.pause();
    setT(clock.now());
    setPlaying(false);
  };
  const seekTo = (ms: number): void => {
    clock.seek(ms);
    setT(ms);
  };
  const changeMode = (next: Mode): void => {
    if (next === mode) return;
    if (playing) {
      clock.pause();
      setT(clock.now());
      setPlaying(false);
    }
    setMode(next);
  };
  const stepScene = (delta: number): void => {
    const target = Math.min(Math.max(frame.sceneIndex + delta, 0), doc.scenes.length - 1);
    seekTo(sceneStarts[target] ?? 0);
  };

  const runExport = async (): Promise<void> => {
    if (exporting) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setExporting(true);
    setProgress(null);
    setExportLine("");
    const planned = planFrames({ duration: totalMs, fps: EXPORT_FPS }).length;
    try {
      const result = await exportVideo(doc, {
        fps: EXPORT_FPS,
        width: doc.canvas.width,
        height: doc.canvas.height,
        bitrate: EXPORT_BITRATE,
        resolveFrame: (ms) => {
          const located = locateFrame(doc, ms);
          if (located === null) return null;
          const target = doc.scenes[located.sceneIndex];
          return target === undefined ? null : { scene: target, snapshot: resolveScene(target, located.localT) };
        },
        scheduler: {
          now: monotonic,
          onProgress: (next) => { setProgress(next); },
          shouldCancel: () => controller.signal.aborted,
        },
        signal: controller.signal,
      });
      setExportLine(`P6 dur=${String(result.durationMs)} frames=${String(result.framesTotal)}/${String(planned)} closed=${String(result.counters.bitmapsClosed)} warns=${String(result.counters.encodeFailures + result.counters.missed)} dropped=${String(result.progress.framesDropped)} reason=${result.progress.reason ?? "none"} urlLen=${String(location.search.length)}`);
      const objectUrl = URL.createObjectURL(result.blob);
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = `player-export-${String(result.durationMs)}ms-${String(EXPORT_FPS)}fps.webm`;
      link.click();
      setTimeout(() => { URL.revokeObjectURL(objectUrl); }, 5000);
    } catch (error) {
      setExportLine(error instanceof ExportCancelledError ? "导出已取消（无产物）" : `导出失败：${String(error)}`);
    } finally {
      abortRef.current = null;
      setExporting(false);
    }
  };

  return (
    <div data-role="player-shell" ref={shellRef} style={SHELL_STYLE}>
      <div data-role="player-bar" style={BAR_STYLE}>
        <strong>{doc.title}</strong>
        <button type="button" data-role="player-mode-present" onClick={() => { changeMode("present"); }}>
          演示
        </button>
        <button type="button" data-role="player-mode-film" onClick={() => { changeMode("film"); }}>
          影片
        </button>
        <button type="button" data-role="player-play" disabled={mode !== "film"} onClick={play}>
          播放
        </button>
        <button type="button" data-role="player-pause" disabled={mode !== "film"} onClick={pause}>
          暂停
        </button>
        <button type="button" data-role="player-prev" disabled={mode !== "present"} onClick={() => { stepScene(-1); }}>
          上一幕
        </button>
        <button type="button" data-role="player-next" disabled={mode !== "present"} onClick={() => { stepScene(1); }}>
          下一幕
        </button>
        <button type="button" data-role="player-export" disabled={exporting} onClick={() => { void runExport(); }}>
          导出视频
        </button>
        <button type="button" data-role="player-export-cancel" disabled={!exporting} onClick={() => { abortRef.current?.abort(); }}>
          取消导出
        </button>
        <input
          type="range"
          data-role="player-seek"
          min={0}
          max={maxMs}
          step={1}
          value={clampSeekMs(clampedT, totalMs)}
          onChange={(e) => { seekTo(clampSeekMs(Number(e.target.value), totalMs)); }}
          style={{ flex: "1 1 320px", minWidth: 200 }}
        />
        <select
          data-role="player-rate"
          value={String(rate)}
          onChange={(e) => { changeRate(Number(e.target.value)); }}
        >
          {RATES.map((r) => (<option key={r} value={String(r)}>{`${r}x`}</option>))}
        </select>
        <button type="button" data-role="player-fullscreen" onClick={toggleFullscreen}>全屏</button>
      </div>
      <div data-role="player-stats" style={BAR_STYLE}>
        {`mode=${mode} t=${t} scene=${frame.sceneIndex + 1}/${doc.scenes.length} localT=${frame.localT} visible=${visibleCount}/${snapshot.elements.length} playing=${playing ? 1 : 0}`}
      </div>
      <div data-role="player-export-progress" style={BAR_STYLE}>
        {progress === null ? `export=${exporting ? "starting" : "idle"}` : `export=${progress.phase} ${String(progress.framesEncoded)}/${String(progress.framesTotal)} ${String(progress.elapsedMs)}ms`}
      </div>
      {exportLine === "" ? null : <div data-role="player-export-line" style={BAR_STYLE}>{exportLine}</div>}
      <div data-role="player-stage" style={STAGE_STYLE}>
        <SceneRenderer scene={scene} snapshot={snapshot} canvas={doc.canvas} />
      </div>
    </div>
  );
}
