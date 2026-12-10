/**
 * DOM 视频适配器（T21 · §3.3）。
 *
 * engine 侧的池只认 `VideoLike`（`@repo/engine` 的 video-pool）。为守住
 * "renderer 不在运行时依赖 engine" 这条边界（见 index.ts 与 SceneRenderer 里
 * "结构一致、刻意不 import" 的先例），本文件自带一份结构等价的返回类型，
 * 由同时依赖 engine 与 renderer 的宿主在装配处做鸭子类型对齐：
 *   createVideoPool({ createVideo: () => createDomVideo(), now })
 *
 * 适配器只做四件事：接管已有元素（可选）、currentTime 秒↔毫秒、事件包成解绑函数、
 * dispose 按归属分语义。**自建**元素才 pause → removeAttribute("src") → load()
 * （少了 load()，旧解码器在 Chrome 上不释放）；**宿主传入**的元素只解绑事件，
 * 绝不清空别人的 src（CHG-037 D4）。归属在构造时锁定，不靠调用方传 disposed 标志——
 * 池只会调无参的 `dispose()`，把 owned 关进闭包才不会误清宿主元素。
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

/**
 * 建一个受池驱动的视频适配器，返回结构等价的 `VideoLike`。
 *
 * 传入 `existing`（画面里那个 renderer 渲染出的真实 `<video>`）时**不新建元素**，
 * 直接接管它：这是 CHG-037 D1「画面里的元素与池 seek 的元素是同一个对象」的落点。
 * 不传时才 `document.createElement` 并按池的需要设默认属性。
 */
export function createDomVideo(existing?: HTMLVideoElement): VideoLikeAdapter {
  const owned = existing === undefined;
  const el = existing ?? document.createElement("video");
  if (owned) {
    el.muted = true;
    el.playsInline = true;
    el.preload = "auto";
  }
  // 记录自己挂上去的监听，dispose 时统一解绑（宿主元素也要清干净我们加的东西）。
  const bound: Array<() => void> = [];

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
      // 我们自己加的事件，无论归属都要解绑。
      for (const off of bound.splice(0)) off();
      // 归属语义分离（CHG-037 D4）：只有自建元素才拆除；宿主元素原样归还。
      if (!owned) return;
      el.pause();
      el.removeAttribute("src");
      el.load(); // 关键：不 load() 就不释放解码器
    },
    on(event, fn): () => void {
      el.addEventListener(event, fn);
      const off = (): void => el.removeEventListener(event, fn);
      bound.push(off);
      return off;
    },
  };
}
