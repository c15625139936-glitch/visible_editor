/**
 * Clock：回答"现在是第几毫秒"（01 第 3 节：Clock 与 resolve 分离，
 * 播放、拖进度条、逐帧导出走同一条代码路径）。
 *
 * T02 阶段是**最小可用实现**：固定步长推进，时间源可注入。
 * T10（W1）会替换为 audio 基准 + rAF 双源同步（05 任务表），所以这里
 * 把 schedule 做成注入点，宿主（浏览器 / Node 导出）各自提供节拍。
 *
 * 状态只存在于 createClock() 返回的闭包内——模块级无可变状态，
 * 同一入参的两个 Clock 实例互不影响。
 */

export type TickListener = (tMs: number) => void;

export interface Clock {
  /** 开始推进；已到达终点或正在播放时为 no-op */
  play(): void;
  /** 暂停；保留当前位置 */
  pause(): void;
  /** 跳转（整数毫秒，越界夹取到 [0, durationMs]）；立即广播一次 tick */
  seek(tMs: number): void;
  /** 当前毫秒（整数） */
  now(): number;
  /** 订阅 tick，返回取消订阅函数 */
  onTick(listener: TickListener): () => void;
}

export interface ClockOptions {
  /** 作品总时长（毫秒，各场景 duration 累加），播到终点自动停止 */
  durationMs: number;
  /** 节拍步长，默认 16ms；T10 换双源同步后由时间源驱动 */
  tickMs?: number;
  /**
   * 可注入的节拍调度器，返回取消函数。
   * 测试注入假计时器；Node 导出与浏览器默认可用 setTimeout。
   */
  schedule?: (callback: () => void, delayMs: number) => () => void;
}

const DEFAULT_TICK_MS = 16;

function defaultSchedule(callback: () => void, delayMs: number): () => void {
  const handle = setTimeout(callback, delayMs);
  return () => clearTimeout(handle);
}

export function createClock(options: ClockOptions): Clock {
  const durationMs = Math.max(0, Math.trunc(options.durationMs));
  const tickMs = Math.max(1, Math.trunc(options.tickMs ?? DEFAULT_TICK_MS));
  const schedule = options.schedule ?? defaultSchedule;
  const listeners = new Set<TickListener>();

  let currentMs = 0;
  let playing = false;
  let cancelScheduled: (() => void) | null = null;

  const emit = (): void => {
    for (const listener of listeners) {
      listener(currentMs);
    }
  };

  const stopScheduling = (): void => {
    if (cancelScheduled !== null) {
      cancelScheduled();
      cancelScheduled = null;
    }
  };

  const step = (): void => {
    cancelScheduled = null;
    if (!playing) return;
    currentMs = Math.min(currentMs + tickMs, durationMs);
    emit();
    if (currentMs >= durationMs) {
      playing = false;
      return;
    }
    cancelScheduled = schedule(step, tickMs);
  };

  return {
    play() {
      if (playing || currentMs >= durationMs) return;
      playing = true;
      cancelScheduled = schedule(step, tickMs);
    },
    pause() {
      playing = false;
      stopScheduling();
    },
    seek(tMs) {
      stopScheduling();
      currentMs = Math.min(Math.max(0, Math.trunc(tMs)), durationMs);
      emit();
      if (playing && currentMs < durationMs) {
        cancelScheduled = schedule(step, tickMs);
      }
    },
    now() {
      return currentMs;
    },
    onTick(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
