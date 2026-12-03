/**
 * DOM 视频适配器（T21 · §3.3）。
 *
 * engine 侧的池只认 `VideoLike`（`@repo/engine` 的 video-pool）。为守住
 * "renderer 不在运行时依赖 engine" 这条边界（见 index.ts 与 SceneRenderer 里
 * "结构一致、刻意不 import" 的先例），本文件自带一份结构等价的返回类型，
 * 由同时依赖 engine 与 renderer 的宿主在装配处做鸭子类型对齐：
 *   createVideoPool({ createVideo: () => createDomVideo(), now })
 *
 * 适配器只做三件事：currentTime 秒↔毫秒、事件包成解绑函数、dispose 里
 * pause → removeAttribute("src") → load()。少了 load()，旧解码器在 Chrome 上不释放。
 */

/**
 * 与 `@repo/engine` 的 `VideoLike` 结构一致，**刻意不 import**（守运行时依赖方向）。
 * 宿主装配处把本类型对象交给 `createVideoPool` 时，靠 TS 鸭子类型对齐 engine 的 `VideoLike`。
 */
export interface VideoLikeAdapter {
  src: string;
  readonly readyState: number;
  readonly durationMs: number;
  currentTimeMs: number;
  paused: boolean;
  play(): void;
  pause(): void;
  dispose(): void;
  on(event: "loadeddata" | "seeked" | "error", fn: () => void): () => void;
  /** 额外的底层节点：宿主需把它挂进文档，导出/探针需对它 drawImage。不在 engine 的 `VideoLike` 里，但结构上多余成员不影响赋值。 */
  readonly element: HTMLVideoElement;
}

/** 建一个受池驱动的视频元素，返回结构等价的 `VideoLike`。 */
export function createDomVideo(): VideoLikeAdapter {
  const el = document.createElement("video");
  el.muted = true;
  el.playsInline = true;
  el.preload = "auto";

  return {
    element: el,
    get src(): string {
      return el.src;
    },
    set src(value: string) {
      el.setAttribute("src", value);
    },
    get readyState(): number {
      return el.readyState;
    },
    // duration 可能为 NaN/Infinity（未就绪）：交给池按 0 处理，适配器不兜。
    get durationMs(): number {
      return el.duration * 1000;
    },
    get currentTimeMs(): number {
      return el.currentTime * 1000;
    },
    set currentTimeMs(value: number) {
      el.currentTime = value / 1000;
    },
    get paused(): boolean {
      return el.paused;
    },
    set paused(value: boolean) {
      if (value) el.pause();
      else el.play().catch(() => undefined); // 自动播放策略可能拒绝，交给宿主下一帧重试
    },
    play(): void {
      el.play().catch(() => undefined);
    },
    pause(): void {
      el.pause();
    },
    dispose(): void {
      el.pause();
      el.removeAttribute("src");
      el.load(); // 关键：不 load() 就不释放解码器
    },
    on(event, fn): () => void {
      el.addEventListener(event, fn);
      return () => el.removeEventListener(event, fn);
    },
  };
}
