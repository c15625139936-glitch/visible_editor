/**
 * 导出进度调度器（T32 §3.2）。纯状态机，三条硬纪律：
 *
 * - **不碰任何宿主 API**：时钟只来自 `deps.now()`，进度只经 `deps.onProgress` 回传。
 *   帧序也不在这里算——总帧数由调用方给（renderer 的 `planFrames`）。
 * - **进度是真进度**：`framesEncoded` 只在编码器真的收下那一帧时加一，
 *   不许用定时器假装，也不用"渲染完多少帧"冒充。
 * - **丢帧不许静默**：`finish()` 先对账再转 done；对不上或丢过帧一律转 failed。
 *
 * 阶段只往前走一次：done / failed / cancelled 是终态，先到的赢。
 * 这样"取消之后又报错"不会把已定的结论改掉，宿主读到的终态与实际停止原因一致。
 */

export type ExportPhase =
  | "idle"
  | "rendering"
  | "encoding"
  | "flush"
  | "done"
  | "failed"
  | "cancelled";

export interface ExportProgress {
  readonly phase: ExportPhase;
  readonly framesTotal: number;
  readonly framesEncoded: number;
  readonly framesDropped: number;
  /** 由注入的 now() 算出的已用时长；未 begin 之前恒为 0 */
  readonly elapsedMs: number;
  /** failed 的原因；其余阶段为 null */
  readonly reason: string | null;
}

export interface SchedulerDeps {
  /** 唯一时间源，注入（测试可完全确定化） */
  now(): number;
  onProgress(progress: ExportProgress): void;
  /** 每帧问一次，供宿主取消 */
  shouldCancel(): boolean;
}

export interface ExportScheduler {
  begin(framesTotal: number): void;
  /**
   * 每帧喂编码器之前问一次。返回 true 表示必须停手（宿主取消，或已进终态），
   * 调用方不得再往编码器送帧。
   */
  poll(): boolean;
  frameEncoded(): void;
  frameDropped(): void;
  beginFlush(): void;
  finish(): void;
  fail(reason: string): void;
  cancel(): void;
  progress(): ExportProgress;
}

const TERMINAL: readonly ExportPhase[] = ["done", "failed", "cancelled"];

function isTerminal(phase: ExportPhase): boolean {
  return TERMINAL.includes(phase);
}

export function createExportScheduler(deps: SchedulerDeps): ExportScheduler {
  let phase: ExportPhase = "idle";
  let framesTotal = 0;
  let framesEncoded = 0;
  let framesDropped = 0;
  let startedAt = 0;
  let reason: string | null = null;

  const snapshot = (): ExportProgress => ({
    phase,
    framesTotal,
    framesEncoded,
    framesDropped,
    elapsedMs: phase === "idle" ? 0 : deps.now() - startedAt,
    reason,
  });

  const emit = (): void => {
    deps.onProgress(snapshot());
  };

  const settle = (next: ExportPhase, why: string | null): void => {
    if (isTerminal(phase)) return;
    phase = next;
    reason = why;
    emit();
  };

  return {
    begin(nextTotal: number): void {
      if (phase !== "idle") return;
      phase = "rendering";
      framesTotal = nextTotal;
      framesEncoded = 0;
      framesDropped = 0;
      startedAt = deps.now();
      emit();
    },

    poll(): boolean {
      if (isTerminal(phase)) return true;
      if (!deps.shouldCancel()) return false;
      settle("cancelled", null);
      return true;
    },

    frameEncoded(): void {
      if (isTerminal(phase)) return;
      framesEncoded += 1;
      // 第一帧收下之后就是编码阶段；渲染阶段只是"还没喂进去"的别名。
      // 只升不降：flush 之后不该再有帧进来，真进来了也不把阶段拽回去。
      if (phase === "rendering") phase = "encoding";
      emit();
    },

    frameDropped(): void {
      if (isTerminal(phase)) return;
      framesDropped += 1;
      emit();
    },

    beginFlush(): void {
      if (isTerminal(phase)) return;
      phase = "flush";
      emit();
    },

    finish(): void {
      if (isTerminal(phase)) return;
      // 对账：少一帧就是静默丢帧，不许转 done
      if (framesEncoded + framesDropped !== framesTotal) {
        settle(
          "failed",
          `帧数对不上：已编码 ${framesEncoded} + 已丢 ${framesDropped} ≠ 总帧数 ${framesTotal}`,
        );
        return;
      }
      // 丢过帧的导出不是成功导出：容器里就是缺画面
      if (framesDropped > 0) {
        settle("failed", `有 ${framesDropped} 帧被编码器拒收，导出产物缺画面`);
        return;
      }
      settle("done", null);
    },

    fail(why: string): void {
      settle("failed", why);
    },

    cancel(): void {
      settle("cancelled", null);
    },

    progress(): ExportProgress {
      return snapshot();
    },
  };
}
