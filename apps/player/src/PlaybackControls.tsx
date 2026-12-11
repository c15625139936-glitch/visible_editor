import type { CSSProperties } from "react";

export type PlaybackMode = "present" | "film";

export interface PlaybackControlsProps {
  title: string;
  mode: PlaybackMode;
  playing: boolean;
  exporting: boolean;
  t: number;
  maxMs: number;
  rate: number;
  style?: CSSProperties;
  onMode: (mode: PlaybackMode) => void;
  onPlay: () => void;
  onPause: () => void;
  onStep: (delta: 1 | -1) => void;
  onSeek: (ms: number) => void;
  onRate: (value: number) => void;
  onFullscreen: () => void;
  onExport: () => void;
  onCancelExport: () => void;
}

const RATES = [0.5, 1, 1.5, 2] as const;

export function PlaybackControls(props: PlaybackControlsProps) {
  return (
      <div data-role="player-bar" style={props.style}>
        <strong>{props.title}</strong>
        <button type="button" data-role="player-mode-present" onClick={() => { props.onMode("present"); }}>
          演示
        </button>
        <button type="button" data-role="player-mode-film" onClick={() => { props.onMode("film"); }}>
          影片
        </button>
        <button type="button" data-role="player-play" disabled={props.mode !== "film"} onClick={props.onPlay}>
          播放
        </button>
        <button type="button" data-role="player-pause" disabled={props.mode !== "film"} onClick={props.onPause}>
          暂停
        </button>
        <button type="button" data-role="player-prev" disabled={props.mode !== "present"} onClick={() => { props.onStep(-1); }}>
          上一幕
        </button>
        <button type="button" data-role="player-next" disabled={props.mode !== "present"} onClick={() => { props.onStep(1); }}>
          下一幕
        </button>
        <button type="button" data-role="player-export" disabled={props.exporting} onClick={() => { props.onExport(); }}>
          导出视频
        </button>
        <button type="button" data-role="player-export-cancel" disabled={!props.exporting} onClick={() => { props.onCancelExport(); }}>
          取消导出
        </button>
        <input
          type="range"
          data-role="player-seek"
          min={0}
          max={props.maxMs}
          step={1}
          value={props.t > props.maxMs ? props.maxMs : props.t}
          onChange={(e) => { props.onSeek(Number(e.target.value)); }}
          style={{ flex: "1 1 320px", minWidth: 200 }}
        />
        <select
          data-role="player-rate"
          value={String(props.rate)}
          onChange={(e) => { props.onRate(Number(e.target.value)); }}
        >
          {RATES.map((r) => (<option key={r} value={String(r)}>{`${r}x`}</option>))}
        </select>
        <button type="button" data-role="player-fullscreen" onClick={props.onFullscreen}>全屏</button>
      </div>
  );
}
