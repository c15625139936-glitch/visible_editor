/**
 * Clock：查询式时钟，只回答"现在第几毫秒"（CHG-028 / T10）。
 *
 * 它是全项目唯一允许接触真实时间的组件，但**自己不读任何时间源**：
 * 单调时钟与音频时钟都由宿主经 `ClockSources` 注入（D4）。这样 60 秒漂移能在
 * vitest 里被模拟，而不必真等 60 秒；也保证 engine 不碰 `window` / `document` /
 * `AudioContext` / `requestAnimationFrame` / `Date.now`。
 *
 * 本文件**不驱动画面**：没有 `setTimeout` 轮询、没有 rAF 循环，时钟只被 `now()` 问。
 * 驱动属 T21 与播放页。状态只存在于 `createClock()` 返回的闭包内——模块级无可变状态，
 * 两个实例互不影响，也不存全局单例。
 *
 * 五条约定（签名即契约）：
 * 1. `monotonic()` 的单位由调用方保证是**毫秒**（`performance.now()` 可直接注入）。
 * 2. `audio()` 返回 `null` 表示"此刻没有可信读数"（未播放 / 未解码 / 跨源污染）；
 *    `null` 时**不得校锚**，退回单调推进，而不是沿用上一次读数。
 * 3. `now()` 返回**整数毫秒**，同一实例内**单调不减**；唯一显式后退入口是 `seek()`，
 *    外加音频作为权威源时的硬对齐（D1：有音频以音频为准）。
 * 4. `driftToleranceMs` 默认 **5**（D6 裁定，2026-12-03）：锯齿上界=容差，默认必须 <10；
 *    容差内的偏差**不校**——否则每帧抖动会让画面发麻。粒度粗的源（50–250ms）可显式放宽。
 * 5. 有音频以音频时钟为准，无音频以单调时钟为准；rAF 从不做权威（不在本文件出现）。
 */

export interface AudioReading {
  readonly seconds: number;
}

export interface ClockSources {
  readonly monotonic: () => number;
  readonly audio?: () => AudioReading | null;
}

export interface Clock {
  play(): void;
  pause(): void;
  seek(tGlobalMs: number): void;
  setRate(rate: number): void;
  now(): number;
  isPlaying(): boolean;
  rate(): number;
}

const DEFAULT_DRIFT_TOLERANCE_MS = 5;

export function createClock(
  sources: ClockSources,
  options?: { driftToleranceMs?: number; onAudioAlign?: () => void },
): Clock {
  const driftToleranceMs = options?.driftToleranceMs ?? DEFAULT_DRIFT_TOLERANCE_MS;
  // 硬对齐的一次性通知：调用方据此让音频排程重排（T33-b D2）。不传即 no-op。
  const onAudioAlign = options?.onAudioAlign;

  // offset（tGlobal 冻结值，内部允许浮点）与 anchor（锚点处的 monotonic 读数）。
  // 构造期不调用任何源：初始即"停在 0"，符合 E1"未播放不调用源"。
  let offset = 0;
  let anchor = 0;
  let currentRate = 1;
  let playing = false;
  // 单调不减的下界：上一次对外吐出的整数毫秒。
  let emitted = 0;

  // E2 唯一推进公式，全文件只此一处；其余地方一律通过它结算。
  const project = (monoNow: number): number => offset + currentRate * (monoNow - anchor);

  return {
    play(): void {
      if (playing) return;
      // E5 恢复：重锚到当前 monotonic，offset 保持冻结值；禁止用暂停期间的源时间差推算。
      anchor = sources.monotonic();
      playing = true;
    },

    pause(): void {
      if (!playing) return;
      // E4 冻结的是 tGlobal（写回 offset），不是 anchor。
      offset = project(sources.monotonic());
      playing = false;
    },

    seek(tGlobalMs: number): void {
      // E7：offset = t、anchor = monotonic()，播放中立即生效（不排队、不等下一帧）。
      offset = tGlobalMs;
      anchor = sources.monotonic();
      // seek 是单调不减的显式后退例外——把下界一起拉到新位置。
      emitted = Math.round(tGlobalMs);
    },

    setRate(rate: number): void {
      // D3 / E6：先按旧率结算到当前时刻，再换率重锚，切换点位置连续。
      if (playing) {
        offset = project(sources.monotonic());
      }
      currentRate = rate;
      anchor = sources.monotonic();
    },

    now(): number {
      if (!playing) {
        // E1 / E9（未播放）：恒为当前位置，不调用源。
        return Math.round(offset);
      }
      const monoNow = sources.monotonic();
      let raw = project(monoNow);

      // E3 音频校锚：仅当有音频读数、且偏差**严格大于**容差时才硬对齐到音频权威值。
      const audio = sources.audio;
      if (audio !== undefined) {
        const reading = audio();
        if (reading !== null) {
          const audioMs = reading.seconds * 1000;
          if (Math.abs(audioMs - raw) > driftToleranceMs) {
            offset = audioMs;
            anchor = monoNow;
            emitted = Math.round(audioMs);
            raw = audioMs;
            onAudioAlign?.();
          }
        }
        // reading === null → 约定 2：不校锚，沿用上面已算好的单调 raw。
      }

      // E8：出口取整 + 单调不减（Math.max 兜住浮点抖动；后退只发生在 seek / 音频权威对齐）。
      const value = Math.max(emitted, Math.round(raw));
      emitted = value;
      return value;
    },

    isPlaying(): boolean {
      return playing;
    },

    rate(): number {
      return currentRate;
    },
  };
}
