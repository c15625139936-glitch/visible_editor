/**
 * 播放会话的生命周期挂钩：**只在真的卸载时结束会话**。
 *
 * 为什么需要这一层而不是直接 `useEffect(() => () => stop(), [playSession])`：
 *
 * ① React 的 `StrictMode`（dev 默认）会「挂载 → 立刻卸载 → 再挂载」地跑一遍 effect，
 *    朴素的 cleanup 会在挂载后约 100ms 就把会话发 end 掉。真机第一次验收就是这么坏的：
 *    库里两条会话 `ended_at_ms - started_at_ms` 分别是 96ms / 99ms，`watched_ms` 4ms / 140ms，
 *    而人明明停在播放页好几秒。类型和单测都拦不住，只有真栈数据能看出来。
 * ② 也不能干脆不写 cleanup：SPA 内部换文档时 `pagehide` 不触发。
 *
 * 做法：cleanup 里把"结束"推一个微任务，并对照一次代数（generation）。
 * StrictMode 的"卸载→重挂载"发生在同一次提交里，重挂载会把代数 +1，
 * 于是那次微任务看到代数变了，就知道这只是一次假卸载，不发 end；真卸载没人再动代数，照发。
 */
import { useEffect, useRef } from "react";
import type { PlaySession } from "./play-session.ts";

export function useSessionLifecycle(playSession: PlaySession | undefined): void {
  const generation = useRef(0);

  useEffect(() => {
    if (playSession === undefined) return;
    generation.current += 1;
    const mounted = generation.current;
    return () => {
      generation.current += 1;
      const unmounted = generation.current;
      queueMicrotask(() => {
        // 只有"卸载之后没有重新挂载"才是一次真离开
        if (generation.current === unmounted && unmounted === mounted + 1) playSession.stop();
      });
    };
  }, [playSession]);
}
