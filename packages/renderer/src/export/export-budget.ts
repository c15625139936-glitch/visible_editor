/**
 * 导出参数与背压口径的**唯一来源**（T40-i / `EXP-07`）。
 *
 * 为什么值得单独一个模块：这几个数字此前散在三处——播放页 `App.tsx` 两个本地
 * `const`、`e2e/t40-encode-budget.spec.ts` 里又抄一遍（注释写着"与播放页同值，
 * 靠人眼保持一致"）、生产 `exporter.ts` 一个 8、测量 harness 一个 16。
 * 结果是**文档里"确认了 16"，生产代码里是 8**，两者谁也没错，却没人说得清。
 *
 * 现在把它们收在这里，并**明确区分两个不同的队列阈值**：
 *
 * - `EXPORT_BACKPRESSURE_QUEUE_LIMIT = 8`（**生产**）：真导出时排队超过 8 帧就等它消化。
 *   导出是用户等着的交互，内存与首帧延迟都要紧；8 帧 × 4.4KiB ≈ 35KiB 的缓冲，
 *   足够吸收编码抖动，又不会把用户的 TAB 拖进 GC。
 * - `EXPORT_BENCH_QUEUE_LIMIT = 16`（**只有测量用**）：`T40-c` 的读数里 `queuePeak`
 *   到过 82/90，说明 8 这个阈值在基准里几乎全程触发，每帧都 `setTimeout(4)`——
 *   那不是背压，是**人为饿编码器**，量出来的单帧成本混进了定时器开销。
 *   提到 16 只放宽基准，不动生产语义。
 *
 * 这两个数**故意不相等**。谁想"统一"它们，先回答一句：你要统一的是用户的等待，
 * 还是基准的可比性？答案不同，数字就该不同。
 */

/** 导出帧率。成片标准；显示路径另有 60fps 活性判据，两条分开测，不互相冒充。 */
export const EXPORT_FPS = 30;

/**
 * 导出码率上限。实测 4.4KiB/帧 × 30fps ≈ 1.05Mbps，说明编码器远没顶到这个值——
 * 它是**安全余量**，不是当前约束；等真有大动态画面（镜头推拉、粒子）再据读数重定。
 */
export const EXPORT_BITRATE = 2_000_000;

/** 生产导出的队列背压阈值（见文件头：与基准的 16 不是同一个东西） */
export const EXPORT_BACKPRESSURE_QUEUE_LIMIT = 8;

/** 只有测量路径用的宽松阈值（见文件头） */
export const EXPORT_BENCH_QUEUE_LIMIT = 16;

/** 背压轮询间隔。4ms 是 `setTimeout` 在浏览器里能给的最小档之一，再小只会空转 */
export const EXPORT_BACKPRESSURE_POLL_MS = 4;

/** 一帧的预算（毫秒）= 1000 / fps。判据里所有"占预算多少"都以它为分母 */
export function frameBudgetMs(fps: number = EXPORT_FPS): number {
  return 1000 / fps;
}
