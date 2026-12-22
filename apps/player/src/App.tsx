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
import { PlaybackControls } from "./PlaybackControls";
import { clampSeekMs } from "./seek";
import { buildAudioClips } from "./audio-clips";
import { buildTransitionInput } from "./transition-input.ts";
import type { PlaySession } from "./play-session.ts";
import { useEffect, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import {
  createClock,
  createMixer,
  createVideoPool,
  locateFrame,
  resolveScene,
  transitionAt,
} from "@repo/engine";
import type { AudioReading, Clock, Mixer } from "@repo/engine";
import type { Doc } from "@repo/schema";
import type { AudioAdapter, ExportProgress } from "@repo/renderer";
import {
  createAudioAdapter,
  EXPORT_BITRATE,
  EXPORT_FPS,
  ExportCancelledError,
  exportVideo,
  makeLayersFor,
  planFrames,
  SceneRenderer,
  TransitionStage,
} from "@repo/renderer";
import type { FrameTarget, TransitionInput } from "@repo/renderer";
import type { DocResult } from "./doc-source.ts";
import { exportProgressText } from "./export-status.ts";
import { renderStillBlob, saveBlob, stillFileName, stillLineText } from "./still.ts";
import { useSessionLifecycle } from "./use-session-lifecycle.ts";

type Mode = "present" | "film";

/** sources.audio 要能在运行时摘掉（倍速期间断音频权威），所以这份类型不写 readonly。 */
type MutableClockSources = {
  monotonic: () => number;
  audio: (() => AudioReading | null) | undefined;
};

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

// 导出帧率/码率从 @repo/renderer 取（唯一来源），不在本地再抄一遍：
// 抄出来的常量会和 e2e 判据、生产 exporter 慢慢漂成三个值。

const monotonic = (): number => performance.now();

interface AppProps {
  readonly docResult: DocResult;
  /** `?t=` 起始毫秒，供判据精确定格；缺省 0 */
  readonly startMs?: number | undefined;
  /**
   * `?export=1`（`EXP-08`）：文档就绪后**自动开始一次导出**。
   * 这是"用户从编辑器点了导出视频"的意思，不是页面默认行为——不带这个参数永远不导。
   */
  readonly autoExport?: boolean | undefined;
  /**
   * `?still=1`（`P-06`）：文档就绪后**导出当前这一幕的 PNG** 并下载。
   * 与 `?export=1` 同一套口径：不带这个参数永远不导，下载开关关掉时一并拦。
   */
  readonly autoStill?: boolean | undefined;
  /**
   * 下载开关（`T61 = P-04`）：分享/公开页的解析结果带过来，`false` 时
   * **两处出口都要关**——导出按钮 + `?export=1` 自动导出。
   * 默认 `true`：`?doc=` 本地预览没有服务端，用户自己的文件没有"作者关了下载"这回事。
   */
  readonly downloadAllowed?: boolean | undefined;
  /**
   * `P-08` 会话上报句柄。缺省 = 不统计（`?doc=` 本地预览、测试、旧调用方）。
   * 只在这一层把"播到第几幕"喂给它：App 是唯一知道 `frame.sceneIndex` 的地方。
   */
  readonly playSession?: PlaySession | undefined;
}

export function App({
  docResult,
  startMs = 0,
  autoExport = false,
  autoStill = false,
  downloadAllowed = true,
  playSession,
}: AppProps): ReactNode {
  if (!docResult.ok) {
    return (
      <div data-role="player-error" style={ERROR_STYLE}>
        <strong>播放页打不开这份文档</strong>
        <pre style={PRE_STYLE}>{docResult.message}</pre>
      </div>
    );
  }
  return (
    <Player
      doc={docResult.doc}
      startMs={startMs}
      autoExport={autoExport}
      autoStill={autoStill}
      downloadAllowed={downloadAllowed}
      {...(playSession === undefined ? {} : { playSession })}
    />
  );
}

function Player({
  doc,
  startMs,
  autoExport,
  autoStill,
  downloadAllowed,
  playSession,
}: {
  readonly doc: Doc;
  readonly startMs: number;
  readonly autoExport: boolean;
  readonly autoStill: boolean;
  readonly downloadAllowed: boolean;
  readonly playSession?: PlaySession | undefined;
}): ReactNode {
  const totalMs = doc.scenes.reduce((sum, scene) => sum + scene.duration, 0);
  const maxMs = Math.max(totalMs - 1, 0);

  const volumeRef = useRef(1);
  const audioLineRef = useRef<HTMLDivElement | null>(null);
  const adapterRef = useRef<AudioAdapter | null>(null);
  const clipsRef = useRef<ReturnType<typeof buildAudioClips> | null>(null);
  const clockRef = useRef<Clock | null>(null);
  const mixerRef = useRef<Mixer | null>(null);
  const sourcesRef = useRef<MutableClockSources | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  if (clockRef.current === null) {
    if (clipsRef.current === null) clipsRef.current = buildAudioClips(doc);
    const adapter = createAudioAdapter(
      () => {
        const ctx = audioCtxRef.current ?? (audioCtxRef.current = new AudioContext());
        return {
          get currentTime() { return ctx.currentTime; },
          get state() { return ctx.state; },
          destination: ctx.destination,
          createGain: () => ctx.createGain(),
          createBufferSource: () => ctx.createBufferSource(),
          decodeAudioData: (bytes) => ctx.decodeAudioData(bytes),
        };
      },
      {
        resume: () => audioCtxRef.current?.resume(),
        suspend: () => audioCtxRef.current?.suspend(),
      },
    );
    const mixer = createMixer({ audioNowMs: () => adapter.audioNowMs(), createGraph: () => adapter.createGraph() });
    const sources: MutableClockSources = { monotonic, audio: () => mixer.audioReading() };
    // 全仓唯一一处单调时钟源：时钟与导出调度器共用同一个 now
    const clock = createClock({ monotonic, audio: () => sources.audio?.() ?? null }, { driftToleranceMs: 15, onAudioAlign: () => { mixer.realign(); } });
    clock.seek(startMs);
    clockRef.current = clock;
    mixerRef.current = mixer;
    adapterRef.current = adapter;
    sourcesRef.current = sources;
  }
  const clock = clockRef.current;

  const writeAudioLine = (atMs?: number, driftMs?: number | null, gainVal?: number | null): void => {
    const line = audioLineRef.current;
    if (line === null) return;
    const ac = adapterRef.current?.counters();
    const mc = mixerRef.current?.counters();
    const reading = mixerRef.current?.audioReading() ?? null;
    line.textContent = `audio=${JSON.stringify({ decoded: ac?.decoded ?? -1, missing: ac?.missingBuffers ?? -1, unknown: ac?.unknownDestinations ?? -1, creations: ac?.contextCreations ?? -1, scheduled: mc?.scheduled ?? -1, started: mc?.started ?? -1, stopped: mc?.stopped ?? -1, resyncs: mc?.resyncs ?? -1, failed: mc?.failedLoads ?? -1, clamped: mc?.clampedFades ?? -1, gain: gainVal ?? null, now: Math.round(atMs ?? clock.now()), drift: driftMs ?? null, reading: reading === null ? null : Math.round(reading.seconds * 1000) })}`;
  };

  const [mode, setMode] = useState<Mode>("present");
  const [t, setT] = useState(startMs);
  const [playing, setPlaying] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const [exportLine, setExportLine] = useState("");
  const [stillLine, setStillLine] = useState("");
  const [rate, setRate] = useState(1);
  const [volume, setVolume] = useState(1);
  const shellRef = useRef<HTMLDivElement | null>(null);
  const changeRate = (value: number): void => {
    // 倍速期间摘掉音频权威：setRate 后声卡与时间轴速率不再一致（T22 一期 rate 固定 1.0）
    if (sourcesRef.current !== null) {
      sourcesRef.current.audio = value === 1 ? () => mixerRef.current?.audioReading() ?? null : undefined;
    }
    clockRef.current?.setRate(value);
    if (value === 1) {
      mixerRef.current?.resume(clockRef.current?.now() ?? 0);
    } else {
      mixerRef.current?.pause();
    }
    setRate(value);
    writeAudioLine();
  };
  const changeVolume = (value: number): void => {
    volumeRef.current = value;
    setVolume(value);
    writeAudioLine();
  };
  const toggleFullscreen = (): void => { if (document.fullscreenElement !== null) { void document.exitFullscreen(); return; } void shellRef.current?.requestFullscreen(); };
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const current = mixerRef.current;
    if (current === null) return;
    void current.load(clipsRef.current ?? []).then(() => { writeAudioLine(); });
  }, []);

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const tick = (): void => {
      const nowMs = clock.now();
      const before = mixerRef.current?.audioReading() ?? null;
      const drift = before === null ? null : Math.round(before.seconds * 1000) - nowMs;
      const clips = (clipsRef.current ?? []).map((c) => ({ ...c, gain: c.gain * volumeRef.current }));
      mixerRef.current?.apply(nowMs, clips, { playing: clock.rate() === 1 });
      writeAudioLine(nowMs, drift, clips[0]?.gain ?? null);
      if (nowMs >= totalMs) {
        setT(totalMs - 1);
        clock.pause();
        mixerRef.current?.pause();
        setPlaying(false);
        writeAudioLine();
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
  /**
   * `P-08`：把"播到第几幕"喂给会话。
   *
   * - 用 `frame.sceneIndex` 而不是"当前时间 / 总长"自己算：跳场景、拖进度条、
   *   自动播放三条路径都会走到 `locateFrame`，这里跟着它走就不会与画面不一致。
   * - 看完的判定是 `t >= totalMs`（播放到结尾），不是"停在最后一幕"：手动拖到
   *   最后一幕停下来不算看完。
   * - `playSession` 可能没有（本地预览/测试），整段逻辑对它做可选调用。
   */
  useEffect(() => {
    if (playSession === undefined || frame === null) return;
    playSession.visit(frame.sceneIndex, doc.scenes.length);
    if (t >= totalMs) playSession.finish();
  }, [playSession, frame, doc.scenes.length, t, totalMs]);
  // 卸载/换文档时补一次 end：`pagehide` 在 SPA 内部跳转时不触发。
  // 不能直接写 `() => playSession.stop()`：StrictMode 的假卸载会把会话立刻结束掉，
  // 真机验收就是被它坑的（两条会话各只活 96ms / 99ms）。见 use-session-lifecycle.ts。
  useSessionLifecycle(playSession);
  if (frame === null || scene === undefined) {
    return (
      <div data-role="player-error" style={ERROR_STYLE}>
        {`定位不到帧：t=${t}，作品总长=${totalMs}ms`}
      </div>
    );
  }

  const snapshot = resolveScene(scene, frame.localT);
  const visibleCount = snapshot.elements.filter((item) => item.visible).length;

  /**
   * 转场只在**影片**模式生效（PRD A-05 的取舍，写在这里就是决定）。
   *
   * 演示模式是"按页推进"：`下一幕` 把 t 直接甩到下一幕开头并停住，于是转场的
   * 第一帧（progress ≈ 0，画面上几乎还是上一幕）会变成观众看到的"这一页"，
   * 看起来像没翻过去。演示模式真正的翻页语义是 PPT 的"切过去就定格在新页"，
   * 所以它在渲染层直接跳过转场。影片模式是连续时间轴，转场是时间轴上的一段，
   * 天然合适。
   */
  const transition: TransitionInput | null =
    mode === "film" ? buildTransitionInput(doc, frame.sceneIndex, frame.localT) : null;

  const play = (): void => {
    clock.play();
    mixerRef.current?.resume(clock.now());
    setPlaying(true);
    writeAudioLine();
  };
  const pause = (): void => {
    clock.pause();
    mixerRef.current?.pause();
    setT(clock.now());
    setPlaying(false);
    writeAudioLine();
  };
  const seekTo = (ms: number): void => {
    clock.seek(ms);
    mixerRef.current?.seek(ms);
    setT(ms);
    writeAudioLine();
  };
  const changeMode = (next: Mode): void => {
    if (next === mode) return;
    if (playing) {
      clock.pause();
      mixerRef.current?.pause();
      setT(clock.now());
      setPlaying(false);
    }
    writeAudioLine();
    setMode(next);
  };
  const stepScene = (delta: number): void => {
    const target = Math.min(Math.max(frame.sceneIndex + delta, 0), doc.scenes.length - 1);
    seekTo(sceneStarts[target] ?? 0);
  };

  /** 作者关掉下载时的那句话：按钮上是 tooltip，`?export=1` 被拦时是导出行原文 */
  const DOWNLOAD_DISABLED_NOTE = "作者关闭了这份作品的下载（导出/下载开关在分享设置里）";

  /**
   * 某个时刻该画成什么样。导出视频（每一帧）与导出静帧（一张）共用这一份换算——
   * 两条出口各写一遍，转场边界上就会给出两张不同的画面，而 P5 判据正是拿它比对的。
   */
  const resolveExportFrame = (ms: number): FrameTarget | null => {
    const located = locateFrame(doc, ms);
    if (located === null) return null;
    const target = doc.scenes[located.sceneIndex];
    if (target === undefined) return null;
    const cut = buildTransitionInput(doc, located.sceneIndex, located.localT);
    return {
      scene: target,
      snapshot: resolveScene(target, located.localT),
      // 与播放页同一个函数：导出帧与播放帧在转场上也走同一条求值（P5）
      ...(cut === null ? {} : { transition: cut }),
    };
  };

  const runExport = async (): Promise<void> => {
    if (exporting) return;
    // 出口一：按钮。`disabled` 已经挡了一层，但按钮可能被键盘/脚本触发，函数自己也要判
    if (!downloadAllowed) {
      setExportLine(DOWNLOAD_DISABLED_NOTE);
      return;
    }
    // 导出的音轨来源与播放同源：scene.audio + 场景起点累加
    const audioClips = buildAudioClips(doc);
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
        resolveFrame: resolveExportFrame,
        /**
         * 视频层接线（E-04）。
         *
         * 之前这条一直空着：`video` 不传，导出的片子对 video 元素什么都不画，
         * 于是"视频速率 / 素材 in-out"这类参数在产物里根本无从验证。
         * 现在把池交给 renderToCanvas，层清单用包内那唯一一份换算
         * （`makeLayersFor`，与编辑画布 / 离屏导出同源），媒体时间换算仍归池。
         */
        video: {
          createPool: createVideoPool,
          now: monotonic,
          layersFor: makeLayersFor(doc),
        },
        scheduler: {
          now: monotonic,
          onProgress: (next) => { setProgress(next); },
          shouldCancel: () => controller.signal.aborted,
        },
        signal: controller.signal,
        // 音轨：与播放页共用同一份 cue 换算（buildAudioClips），不在这里再写一遍
        ...(audioClips.length === 0 ? {} : { audio: { clips: audioClips } }),
      });
      const audioNote = result.audio.included
        ? `audio=on:${String(result.audio.chunks)}`
        : `audio=off:${result.audio.reason ?? "unknown"}`;
      // 容器必须照实报（`T60`）：降级不说明，用户会以为拿到的是 MP4。
      // `fallback` 只在真降级时出现，e2e 就靠它断言"降级为 WebM"这件事发生过。
      const formatNote =
        result.formatReason === null ? `container=${result.container}` : `container=${result.container} fallback=${result.formatReason}`;
      setExportLine(`${audioNote} ${formatNote} codec=${result.videoCodec} P6 dur=${String(result.durationMs)} frames=${String(result.framesTotal)}/${String(planned)} closed=${String(result.counters.bitmapsClosed)} warns=${String(result.counters.encodeFailures + result.counters.missed)} dropped=${String(result.progress.framesDropped)} reason=${result.progress.reason ?? "none"} urlLen=${String(location.search.length)}`);
      const objectUrl = URL.createObjectURL(result.blob);
      const link = document.createElement("a");
      link.href = objectUrl;
      // 后缀跟着真容器走：写死 .webm 会让一份 MP4 被系统按扩展名当成 WebM 打开
      const extension = result.container === "mp4" ? "mp4" : "webm";
      link.download = `player-export-${String(result.durationMs)}ms-${String(EXPORT_FPS)}fps.${extension}`;
      link.click();
      setTimeout(() => { URL.revokeObjectURL(objectUrl); }, 5000);
    } catch (error) {
      setExportLine(error instanceof ExportCancelledError ? "导出已取消（无产物）" : `导出失败：${String(error)}`);
    } finally {
      abortRef.current = null;
      setExporting(false);
    }
  };

  /**
   * `?export=1` 的自动导出（`EXP-08`）。
   *
   * 只跑一次：`didAutoExportRef` 挡住 StrictMode 的双次 effect 与任何后续重渲染
   * （重复导出会连续下载两个文件，且白烧一遍编码）。
   *
   * **不依赖 `runExport`**：它每次渲染都是新函数，进依赖数组会变成"每次渲染都跑"。
   * 这里要的语义是"挂载后、doc 已就绪时跑一次"，所以只依赖 `autoExport`。
   *
   * 已知边界：浏览器可能在没有用户手势时拦下载。这里不做任何"再试一次"的花招，
   * 页面上「导出视频」按钮始终在，用户点一下就能拿到同一个产物。
   */
  /**
   * 导出静帧（`P-06`）：拍「当前这一幕」的一张 PNG，下载开关照样管。
   *
   * 定格时刻取 `startMs`（`?t=`，缺省 0）：页面一进来还没有任何用户操作，
   * "当前"只能是 URL 指定的那一刻；等渲染几帧再取 `t` 反而会漂。
   */
  const runStill = async (): Promise<void> => {
    if (!downloadAllowed) {
      setStillLine(DOWNLOAD_DISABLED_NOTE);
      return;
    }
    const tMs = Math.max(0, Math.round(startMs));
    try {
      const result = await renderStillBlob({ doc, tMs, resolveFrame: resolveExportFrame });
      const fileName = stillFileName(tMs, result);
      saveBlob(result.blob, fileName);
      setStillLine(stillLineText({ ...result, tMs, fileName }));
    } catch (error) {
      setStillLine(`导出静帧失败：${String(error)}`);
    }
  };

  const didAutoExportRef = useRef(false);
  useEffect(() => {
    if (!autoExport || didAutoExportRef.current) return;
    didAutoExportRef.current = true;
    // 出口二：`?export=1`。链接可能被转发给任何人，所以这条**必须**自己判一次，
    // 不能指望"按钮是灰的"。拦下来要留痕，否则用户看到的就是"打开没反应"。
    if (!downloadAllowed) {
      setExportLine(DOWNLOAD_DISABLED_NOTE);
      return;
    }
    void runExport();
  }, [autoExport, downloadAllowed]);

  /**
   * `?still=1` 的自动导出（`P-06`）。与 `?export=1` 同样只跑一次：
   * `didAutoStillRef` 挡 StrictMode 双跑；下载开关关掉时保留一行说明，不静默。
   */
  const didAutoStillRef = useRef(false);
  useEffect(() => {
    if (!autoStill || didAutoStillRef.current) return;
    // 两个开关同时出现（有人手工拼 URL）时只导视频：一条链接同时下两个文件，
    // 用户根本分不清哪个是哪个；视频那份更贵，优先它
    if (autoExport) return;
    didAutoStillRef.current = true;
    if (!downloadAllowed) {
      setStillLine(DOWNLOAD_DISABLED_NOTE);
      return;
    }
    void runStill();
  }, [autoStill, downloadAllowed]);

  return (
    <div data-role="player-shell" ref={shellRef} style={SHELL_STYLE}>
      <PlaybackControls
        title={doc.title}
        mode={mode}
        playing={playing}
        exporting={exporting}
        canExport={downloadAllowed}
        t={clampedT}
        maxMs={maxMs}
        rate={rate}
        volume={volume}
        onVolume={changeVolume}
        style={BAR_STYLE}
        onMode={changeMode}
        onPlay={play}
        onPause={pause}
        onStep={(d) => { stepScene(d); }}
        onSeek={(ms) => { seekTo(clampSeekMs(ms, totalMs)); }}
        onRate={changeRate}
        onFullscreen={toggleFullscreen}
        onExport={() => { void runExport(); }}
        onCancelExport={() => { abortRef.current?.abort(); }}
      />
      <div data-role="player-stats" style={BAR_STYLE}>
        {`mode=${mode} t=${t} scene=${frame.sceneIndex + 1}/${doc.scenes.length} localT=${frame.localT} visible=${visibleCount}/${snapshot.elements.length} playing=${playing ? 1 : 0}`}
      </div>
      <div data-role="player-audio" ref={audioLineRef} style={BAR_STYLE}>audio=idle</div>
      <div data-role="player-export-progress" style={BAR_STYLE}>
        {exportProgressText(progress, exporting)}
      </div>
      {exportLine === "" ? null : <div data-role="player-export-line" style={BAR_STYLE}>{exportLine}</div>}
      {stillLine === "" ? null : <div data-role="player-still" style={BAR_STYLE}>{stillLine}</div>}
      <div data-role="player-stage" style={STAGE_STYLE}>
        {transition === null ? (
          <SceneRenderer scene={scene} snapshot={snapshot} canvas={doc.canvas} />
        ) : (
          <TransitionStage
            input={transition}
            scene={scene}
            snapshot={snapshot}
            canvas={doc.canvas}
          />
        )}
      </div>
    </div>
  );
}
