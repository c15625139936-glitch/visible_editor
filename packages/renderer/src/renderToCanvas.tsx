/**
 * 离屏导出入口（X07，02 第 5.5 节签名 + 第 9.2 节 DOM 快照方案）。
 *
 * 三步，且只有这三步：
 *   planFrames → 逐帧 mountFrame(t)（建树标记 + 光栅化）→ await onFrame(t, bitmap)
 *
 * 三条硬纪律：
 * - **时间只来自 engine**。全局毫秒 → 场景 + 局部毫秒的换算由注入的 `resolveFrame`
 *   完成（宿主里就是 `locateFrame` + `resolveScene` 两行，文档由宿主柯里化绑好，
 *   CHG-017）。本文件不做任何三层换算，也不新增第二套求值（C3）。
 * - **绘制只有一棵树**。标记由 `<SceneRenderer>` 生成，与编辑画布、播放页同源；
 *   这里只负责把它光栅化成位图，不另画一遍（02 第 9.2 节否决逐元素自绘的原因）。
 * - **视频帧来自池，不来自渲染树里的 `<video>`**（T32 阶段 A / CHG-039）。
 *   标记里的 `<video>` 只是占位（`preload="none"`，不参与解码）；帧由宿主注入的池
 *   按 `plan(t)` 给出、且池确认 seek 完成后才拍进位图。池跑在**导出模式**
 *   （CHG-040：每帧必 seek、以 `seeked` + `readyState >= 2` 判可画，不看漂移）；
 *   等帧超时直接抛错，绝不画旧帧、也不留空位。只有结构性缺席（层不在 plan /
 *   媒体时间越下界 / 池没有解码器）才是显式降级。
 *
 * 背压：`onFrame` 一律 await，并发恒为 1——编码器通常是单线程串行消费，
 * 提前算下一帧只会堆内存。
 *
 * 文件后缀是 .tsx 而不是 .ts：建树要用 JSX。用 `createElement` 绕开 JSX 会把
 * 裸 `"react"` 变成第二个 external 入口，违反本轮"dist 只外置 react/jsx-runtime
 * 与 react-dom"的出口条件。
 */
import { renderToStaticMarkup } from "react-dom/server";
import type { Canvas, Doc, Scene } from "@repo/schema";
import { SceneRenderer, type RenderSnapshot } from "./SceneRenderer";
import { TransitionStage, type TransitionInput } from "./TransitionStage";
import { planFrames, totalDuration } from "./frames";
import {
  createVideoAdapterHost,
  isPooledVideoSurface,
  type PooledVideoSurface,
  type VideoAdapterCounters,
  type VideoAdapterHost,
  type VideoFramePlan,
  type VideoLayerInput,
  type VideoPoolCountersLike,
  type VideoPoolDepsLike,
  type VideoPoolLike,
  type VideoPoolLimitsLike,
} from "./video-adapter";

const SVG_NS = "http://www.w3.org/2000/svg";
const XHTML_NS = "http://www.w3.org/1999/xhtml";
const SVG_DATA_URL_PREFIX = "data:image/svg+xml;charset=utf-8,";

/** 一帧要画什么：命中场景 + 该场景在 localT 时刻的快照（snapshot 与 engine 的 SceneSnapshot 结构一致） */
export interface FrameTarget {
  scene: Scene;
  snapshot: RenderSnapshot;
  /**
   * 本帧落在转场窗口内时给出（PRD A-05）。缺席 = 不转场，只画一幕。
   *
   * 为什么让**宿主**给而不是 renderToCanvas 自己算：`transitionAt` 活在 engine 里，
   * 而 renderer 不在运行时依赖 engine（C3）。宿主本来就负责 `locateFrame` +
   * `resolveScene`，多算一个同样纯函数的转场窗口不引入第二套求值。
   */
  transition?: TransitionInput | undefined;
}

/**
 * 宿主注入的求值入口。**不收 doc**：文档由宿主柯里化绑好（CHG-017），
 * renderer 只把帧点 `t` 交出去，自己不再参与"哪一帧对应哪个场景"的判断。
 *
 * 宿主侧（允许依赖 engine 的地方）的接线就是：
 *
 * ```ts
 * const makeResolveFrame = (doc: Doc): ResolveFrame => (t) => {
 *   const frame = locateFrame(doc, t);
 *   if (!frame) return null;
 *   const scene = doc.scenes[frame.sceneIndex];
 *   return scene ? { scene, snapshot: resolveScene(scene, frame.localT) } : null;
 * };
 * ```
 *
 * 返回 null 表示"这一帧求不出内容"（文档为空、时长不一致），**不是丢帧**：
 * renderToCanvas 会画一张同尺寸空帧保住帧序与时间戳。
 */
export type ResolveFrame = (t: number) => FrameTarget | null;

/** 视频层取帧所需的池与本帧 plan（宿主未注入 video 接线时缺席） */
export interface PaintVideoInput {
  readonly pool: VideoPoolLike;
  readonly plan: VideoFramePlan;
}

/** 光栅化入参：已建好的静态标记 + 目标像素尺寸 */
export interface PaintInput {
  markup: string;
  /** 逻辑导出宽（CSS 像素）；位图实际宽为 width · dpr */
  width: number;
  height: number;
  dpr: number;
  /** 缺席 = 本帧不取视频帧（视频层走显式降级） */
  video?: PaintVideoInput | undefined;
}

/** 模块内可替换的"标记 → 位图"实现。测试替身走这个口子，生产实现是 DOM 快照 */
export type PaintFrame = (input: PaintInput) => Promise<ImageBitmap>;

export interface RenderToCanvasOptions {
  /** 逻辑导出宽，像素 */
  width: number;
  /** 逻辑导出高，像素 */
  height: number;
  /** 像素密度倍率：位图尺寸 = width · dpr × height · dpr */
  dpr: number;
  /** 导出帧率 */
  fps: number;
  /** 求值入口，见 ResolveFrame（文档由宿主自己绑进闭包） */
  resolveFrame: ResolveFrame;
  /**
   * 素材预取映射的读取入口（宿主把 url → 本地 blob 的表包成函数传进来）。
   * 每个**唯一 URL 只调用一次**，结果在本轮导出内复用。
   */
  resolveAsset?: ((url: string) => string) | undefined;
  /** 中断信号：置位后不再回调 onFrame，已创建的位图与离屏容器就地清理 */
  signal?: AbortSignal | undefined;
  /**
   * 视频层接线（T32 阶段 A）。不传即"本次导出没有视频帧"：视频层走显式降级，
   * 不再画持有帧。详见 OffscreenVideoOptions。
   */
  video?: OffscreenVideoOptions | undefined;
}

/** 导出结束时回传给宿主的计数：适配器账本 + 池计数 */
export interface OffscreenVideoCounters {
  readonly adapter: VideoAdapterCounters;
  readonly pool: VideoPoolCountersLike;
}

/**
 * 离屏 video 接线（T32 阶段 A / CHG-039）。
 *
 * 三条纪律：
 * - **池由宿主注入**（`createPool`）：renderer 不在运行时依赖 engine，池的所有权
 *   归本次导出，结束（正常 / 中断 / 抛错）时由本文件 destroy。
 * - **层清单由宿主注入**（`layersFor`），但 renderer **不推媒体时间**：某一层的媒体时间
 *   是池按 `t − layerStartMs` 算的（CHG-016 / C3 管的是"谁换算媒体时间"，这条不变）。
 *   注入点留着只因为池不认识 doc（T21 D1），**不是**因为换算必须宿主自己写：
 *   产品实现就在本包 `offscreen/layers.ts`（CHG-041）。
 *   那份实现只做"已求值元素 → 层描述"的搬运——挑出可见的 video，把 `layerId` / `src` /
 *   `zIndex` 与 `layerStartMs` 原样交出去；`layerStartMs` 是**全局**毫秒
 *   （场景起点累加 + `timing.start`，与 `plan(t)` 的 `t` 同一时间轴），
 *   不是时间换算，也不引入时钟。
 * - **`allowSelfBuild` 默认 true**：导出没有渲染树可接管，账本必然未命中
 *   （CHG-037 D7 的自建分支只在这里开）；预览路径不传这个选项。
 */
export interface OffscreenVideoOptions {
  /** 建池工厂：宿主传 engine 的 `createVideoPool`（鸭子类型，不 import engine） */
  createPool: (deps: VideoPoolDepsLike, limits?: VideoPoolLimitsLike) => VideoPoolLike;
  /** 池的唯一时间源，透传（导出用 `() => performance.now()` 即可） */
  now(): number;
  /** 本帧的视频层清单；`t` 就是 planFrames 给的那个全局毫秒，不额外取整 */
  layersFor(t: number, target: FrameTarget): readonly VideoLayerInput[];
  /** 未命中账本时是否自建游离解码器。导出必须 true；传 false 仅用于反证（missed 暴涨） */
  allowSelfBuild?: boolean;
  /**
   * 池的 limits 覆盖（maxDecoders / prefetchAheadMs 等）。
   *
   * 导出模式由本文件**强制打开**（`exportMode: true`，CHG-040）：每帧必 seek、
   * 不以 currentTime 漂移判可画。`seekToleranceMs` 在导出模式下不参与判可画，
   * 留着只是给宿主一个可覆盖的字段。
   */
  limits?: VideoPoolLimitsLike;
  /** 结束（含中断、抛错）时回传计数，供宿主断言 `selfBuilt === 层数`、`missed === 0` */
  onCounters?: ((counters: OffscreenVideoCounters) => void) | undefined;
}

/** 本次导出的视频接线：池 + 层清单入口 + 计数回传 */
interface VideoWiring {
  readonly pool: VideoPoolLike;
  readonly layersFor: (t: number, target: FrameTarget) => readonly VideoLayerInput[];
  /** 计数要在 destroy 之前读（池 destroy 后调 counters 抛 POOL_DESTROYED） */
  report(): void;
}

function createVideoWiring(options: OffscreenVideoOptions | undefined): VideoWiring | null {
  if (options === undefined) return null;
  const adapterHost: VideoAdapterHost = createVideoAdapterHost({
    allowSelfBuild: options.allowSelfBuild ?? true,
  });
  const pool = options.createPool(
    {
      // 三个都包一层箭头：不靠"被拆出来的方法恰好不用 this"这种运气
      createVideo: (ctx) => adapterHost.createVideo(ctx),
      now: () => options.now(),
    },
    // 导出模式强制打开（CHG-040）：宿主传进来的 limits 覆盖不了这一条
    { ...options.limits, exportMode: true },
  );
  return {
    pool,
    layersFor: (t, target) => options.layersFor(t, target),
    report: () => {
      options.onCounters?.({ adapter: adapterHost.counters(), pool: pool.counters() });
    },
  };
}

/** 帧出口。bitmap 的所有权移交回调方，用完请自行 close() */
export type FrameSink = (t: number, bitmap: ImageBitmap) => Promise<void> | void;

let paintFrame: PaintFrame = paintDomSnapshot;

/**
 * @internal 仅供测试替换光栅化那一步（node 环境没有 DOM）。
 * 传 null 还原生产实现。**不从包入口 re-export**，生产代码不得调用。
 */
export function setPaintFrameForTests(next: PaintFrame | null): void {
  paintFrame = next ?? paintDomSnapshot;
}

/**
 * 把一帧画成静态标记。与 SceneRenderer 共用同一棵组件树，不带任何交互层。
 * 转场帧走 `TransitionStage`（同一个组件播放页也在用），不是第二条绘制管线。
 */
function buildFrameMarkup(
  target: FrameTarget,
  canvas: Canvas,
  resolveAsset: (url: string) => string,
): string {
  // 导出树里的 <video> 只是占位：帧由池给，占位节点不得去抢解码器
  const videoPreload = "none" as const;
  if (target.transition !== undefined) {
    return renderToStaticMarkup(
      <TransitionStage
        input={target.transition}
        scene={target.scene}
        snapshot={target.snapshot}
        canvas={canvas}
        resolveAsset={resolveAsset}
        videoPreload={videoPreload}
      />,
    );
  }
  return renderToStaticMarkup(
    <SceneRenderer
      scene={target.scene}
      snapshot={target.snapshot}
      canvas={canvas}
      resolveAsset={resolveAsset}
      videoPreload={videoPreload}
    />,
  );
}

/**
 * 空帧标记：一块与导出档同尺寸、填 `canvas.background` 的画布。
 *
 * 这是唯一一处不经 `<SceneRenderer>` 的标记，但它不含任何元素绘制——
 * 不构成第二套绘制管线（判断口诀："这个能力播放页要不要"，答案是不需要，
 * 它只是导出帧序里的一个占位时刻）。
 */
function buildEmptyFrameMarkup(canvas: Canvas): string {
  return renderToStaticMarkup(
    <div
      data-role="empty-frame"
      style={{ width: canvas.width, height: canvas.height, backgroundColor: canvas.background }}
    />,
  );
}

/**
 * 按文档逐帧渲染到位图，串行回调 onFrame。
 *
 * 中断语义：signal 置位后循环立即停止，不再产生新的 onFrame 调用；
 * 宿主在 await 之后自查 `signal.aborted` 区分"导完"与"导到一半"。
 * 抢占点只在帧与帧之间（含取到位图之后），单帧内部不中断——一帧最多一次
 * 4K 光栅化，为此加中止通道的复杂度不值。
 */
export async function renderToCanvas(
  doc: Doc,
  options: RenderToCanvasOptions,
  onFrame: FrameSink,
): Promise<void> {
  const { width, height, dpr, fps, resolveFrame, signal } = options;

  // 导出档只改像素尺寸，元素相对坐标不变，所以换算结果等比放大（X05 测试 4 断言的性质）
  const exportCanvas: Canvas = { ...doc.canvas, width, height };
  const frames = planFrames({ duration: totalDuration(doc), fps });

  // 每个唯一 URL 只解析一次：素材在 30fps 下会被同一帧序列反复引用
  const assetCache = new Map<string, string>();
  const resolveAsset = (url: string): string => {
    const hit = assetCache.get(url);
    if (hit !== undefined) return hit;
    const mapped = options.resolveAsset ? options.resolveAsset(url) : url;
    assetCache.set(url, mapped);
    return mapped;
  };

  // 视频层接线：账本在这里建（导出没有渲染树可接管，必须自建），池由宿主注入
  const wiring = createVideoWiring(options.video);

  try {
    for (const t of frames) {
      if (signal?.aborted) return;

      const target = resolveFrame(t);
      // null 走"空帧保时序"：造同尺寸背景色块照常回调，既不 continue 丢帧也不抛错中断
      const markup =
        target === null
          ? buildEmptyFrameMarkup(exportCanvas)
          : buildFrameMarkup(target, exportCanvas, resolveAsset);

      // 视频层：把**同一个 t**（planFrames 的原始值，不额外取整、不换算）交给池，
      // 让"渲染求值"与"媒体时钟"共用一个时间源
      let video: PaintVideoInput | undefined;
      if (target !== null && wiring !== null) {
        const plan = wiring.pool.plan(t, wiring.layersFor(t, target), { playing: false });
        wiring.pool.apply(plan);
        video = { pool: wiring.pool, plan };
      }
      if (signal?.aborted) return;

      const bitmap = await paintFrame({
        markup,
        width,
        height,
        dpr,
        ...(video === undefined ? {} : { video }),
      });
      if (signal?.aborted) {
        bitmap.close();
        return;
      }

      await onFrame(t, bitmap);
    }
  } finally {
    // 无论正常导完、中断还是抛错，都要回传计数并归还解码器
    wiring?.report();
    wiring?.pool.destroy();
  }
}

/** 等图就位：SVG foreignObject 光栅化时未解码的 <img> 会画成空白 */
async function decodeImages(root: HTMLElement): Promise<void> {
  const images = [...root.querySelectorAll("img")];
  await Promise.all(
    images.map(async (image) => {
      if (image.complete) return;
      try {
        await image.decode();
      } catch {
        // 显式降级：单张素材解码失败留空位，不中断整帧（02 第 9.2 节的 CORS 坑）
      }
    }),
  );
}

/**
 * 单帧单层等帧的预算（CHG-040）。导出不允许降级留空位：超了直接抛错。
 * 1s 是"这一帧取不到"的硬线——再长就是拖住整轮导出，而不是在等一个能来的帧。
 */
const VIDEO_FRAME_WAIT_MS = 1000;
/** 轮询 `frameFor` 的间隔：池只暴露"能不能画"，不暴露 seek 事件，只能轮询 */
const VIDEO_FRAME_POLL_MS = 4;

/** @internal 与 resolvePoolFrame 一起导出供单测使用，不从包入口 re-export */
export type PoolFrameResult =
  | { readonly kind: "frame"; readonly surface: PooledVideoSurface }
  | { readonly kind: "missing"; readonly reason: string };

/**
 * 按本帧 plan 向池要这一层的可画表面。
 *
 * 四种"不该等"的情况立刻返回 missing，不空转等满预算：层不在 plan 里 /
 * 被解码器上限挤掉 / 媒体时间越下界 / 池一个解码器都没有（工厂未交出元素，
 * 例如 allowSelfBuild=false 且无登记 —— 等也等不到）。
 *
 * **等帧超时抛错**（CHG-040）：导出留空位就是交出一帧缺视频的画面，而且静默；
 * 超时属于"该来没来"，必须让宿主看到。结构性缺席才走 missing + warn。
 *
 * @internal 光栅化那一步在 node 里跑不了，超时这条只能靠本函数单测盖。
 */
export async function resolvePoolFrame(video: PaintVideoInput, layerId: string): Promise<PoolFrameResult> {
  const planned = video.plan.layers.find((layer) => layer.layerId === layerId);
  if (planned === undefined) return { kind: "missing", reason: "该层不在本帧 plan 里" };
  if (!planned.assigned) return { kind: "missing", reason: "被解码器上限挤掉" };
  if (planned.targetMediaTimeMs === null) return { kind: "missing", reason: "媒体时间越下界" };
  if (video.pool.counters().decoders === 0) {
    return { kind: "missing", reason: "池没有任何解码器（工厂未交出元素）" };
  }

  const deadline = performance.now() + VIDEO_FRAME_WAIT_MS;
  for (;;) {
    const surface = video.pool.frameFor(layerId);
    if (isPooledVideoSurface(surface)) return { kind: "frame", surface };
    if (performance.now() >= deadline) {
      // 导出不许降级留空位（CHG-040）：等不到就是这一帧取不到，抛错让宿主看见
      throw new Error(
        `导出失败：视频层 ${layerId} 在 t=${video.plan.tMs}ms 等帧超时（${VIDEO_FRAME_WAIT_MS}ms），导出不允许留空位`,
      );
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, VIDEO_FRAME_POLL_MS);
    });
  }
}

/** 把池交回的那一帧画成 PNG data URL；跨域污染时抛可定位的错 */
function readFrameDataUrl(source: HTMLVideoElement, width: number, height: number): string {
  const surface = document.createElement("canvas");
  surface.width = width;
  surface.height = height;
  const ctx = surface.getContext("2d");
  if (ctx === null) {
    throw new Error("导出失败：离屏 canvas 取不到 2D 上下文");
  }
  try {
    ctx.drawImage(source, 0, 0, width, height);
    return surface.toDataURL("image/png");
  } catch (error) {
    // 跨域视频会污染 canvas：这正是 02 第 9.2 节要求导出走预取本地副本的原因
    throw new Error(
      `导出失败：视频帧无法读取，素材需同源或已预取为本地副本（${String(error)}）`,
    );
  }
}

/**
 * video 层按池的 plan 取帧贴回树（T32 阶段 A / CHG-039）。
 *
 * 与被替掉的"持有帧"语义的根本差别：帧的位置由 `plan(t)` 算出的目标媒体时间决定，
 * 并等池确认 seek 完成（`frameFor` 非 null）才拍；拿不到就显式降级，不画旧帧。
 * `<video>` 不进 foreignObject（那里的 video 兼容性问题成谜），一律换成 `<img>` 位图。
 */
async function paintVideoFrames(root: HTMLElement, video: PaintVideoInput | undefined): Promise<void> {
  for (const node of [...root.querySelectorAll("video")]) {
    // layerId 直接取渲染树上的 data-element-id（SceneRenderer 已写好），
    // 不在本文件另建 layerId → 元素 的表（装配契约 A5）
    const layerId =
      node.closest('[data-element-type="video"]')?.getAttribute("data-element-id") ?? null;
    const box = node.getBoundingClientRect();
    const drawWidth = Math.max(1, Math.round(box.width));
    const drawHeight = Math.max(1, Math.round(box.height));
    const fit = node.style.objectFit || "cover";

    const result: PoolFrameResult =
      video === undefined
        ? { kind: "missing", reason: "宿主未注入 video 接线" }
        : layerId === null
          ? { kind: "missing", reason: "标记里取不到 data-element-id" }
          : await resolvePoolFrame(video, layerId);

    if (result.kind === "missing") {
      console.warn(
        `导出降级：视频层 ${layerId ?? "(未知)"} 在 t=${video?.plan.tMs ?? "?"}ms 取不到帧（${result.reason}），该层留同尺寸空位`,
      );
      const blank = document.createElement("span");
      blank.setAttribute("data-role", "video-frame-missing");
      if (layerId !== null) blank.setAttribute("data-layer-id", layerId);
      node.replaceWith(blank);
      continue;
    }

    const image = document.createElement("img");
    image.src = readFrameDataUrl(result.surface.element, drawWidth, drawHeight);
    image.alt = "";
    image.setAttribute("data-role", "video-frame");
    if (layerId !== null) image.setAttribute("data-layer-id", layerId);
    image.setAttribute(
      "style",
      `display:block;width:100%;height:100%;object-fit:${fit}`,
    );
    node.replaceWith(image);
    try {
      await image.decode();
    } catch {
      // 显式降级：位图读不出来就让它留空，整帧继续
    }
  }
}

/**
 * 把快照 DOM 序列化成 **XML 良构** 的标记。
 *
 * 这里不能用 `innerHTML`：那是 HTML 序列化，void 元素（`<img>` / `<br>` / `<source>`）
 * 不闭合，嵌进 SVG 的 `foreignObject` 后 XML 解析器直接报
 * "Opening and ending tag mismatch"，整张快照光栅化失败（`image.onerror`）。
 * `XMLSerializer` 按 XML 规则输出：void 元素自闭合，属性值与文本一律转义。
 *
 * 只序列化 host 的**子节点**：host 自己的 `position:fixed;left:-100000px`
 * 是测量用的定位，不能进快照。
 */
function serializeSnapshotXml(root: HTMLElement): string {
  const serializer = new XMLSerializer();
  const parts: string[] = [];
  for (const node of root.childNodes) parts.push(serializer.serializeToString(node));
  return parts.join("");
}

/**
 * 单帧快照 data URL 的硬上限（阶段 A 评审 §14.2 的守卫）。
 *
 * 实测 data: URL 到 10MB 仍然 origin-clean，32MB 以上没测过——不给"更大也行"的默认，
 * 超过就显式失败，绝不静默降级。4K 帧在阶段 B 会碰到这条。
 */
export const SNAPSHOT_DATA_URL_MAX_LENGTH = 32 * 1024 * 1024;

/**
 * data URL 长度守卫。纯函数：光栅化那一步在 node 里跑不了，守卫本身必须能被单测覆盖。
 *
 * @internal 与 setPaintFrameForTests 同口径：不从包入口 re-export，生产代码只在本文件调用。
 */
export function assertSnapshotUrlWithinLimit(url: string): void {
  if (url.length > SNAPSHOT_DATA_URL_MAX_LENGTH) {
    throw new Error(
      `导出失败：单帧快照 data URL 长 ${url.length} 字符，超过 ${SNAPSHOT_DATA_URL_MAX_LENGTH} 上限`,
    );
  }
}

/**
 * 生产实现：DOM 快照 → SVG foreignObject → ImageBitmap。
 *
 * 快照用 **data: URL** 装进 `<img>`，不用 blob: URL——实测（Chromium 148）：
 * 同一份含 `foreignObject` 的 SVG，blob: URL 画进 canvas 会把画布标成跨域污染
 * （`getImageData` / `toDataURL` 抛 SecurityError，交出去的位图读不回像素），
 * 换成 data: URL 就是 origin-clean 的；`crossOrigin="anonymous"` 救不了 blob 那条路。
 * 实测 data: URL 到 10MB 仍然 clean，再大没测过——所以挂了 `assertSnapshotUrlWithinLimit`。
 */
async function paintDomSnapshot(input: PaintInput): Promise<ImageBitmap> {
  const { markup, width, height, dpr, video } = input;

  const host = document.createElement("div");
  host.setAttribute("data-role", "export-frame");
  // 必须真正参与布局：getBoundingClientRect / clientWidth 才有值，
  // 所以用视口外定位，不能用 display:none
  host.style.cssText = `position:fixed;left:-100000px;top:0;width:${width}px;height:${height}px;overflow:hidden;`;
  host.innerHTML = markup;
  document.body.appendChild(host);

  try {
    await decodeImages(host);
    await paintVideoFrames(host, video);

    const svg =
      `<svg xmlns="${SVG_NS}" width="${width}" height="${height}" ` +
      `viewBox="0 0 ${width} ${height}">` +
      `<foreignObject width="100%" height="100%">` +
      `<div xmlns="${XHTML_NS}" style="width:${width}px;height:${height}px;overflow:hidden;">` +
      `${serializeSnapshotXml(host)}</div></foreignObject></svg>`;

    const url = `${SVG_DATA_URL_PREFIX}${encodeURIComponent(svg)}`;
    assertSnapshotUrlWithinLimit(url);

    const image = new Image();
    image.width = width;
    image.height = height;
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("导出失败：SVG 快照光栅化出错"));
      image.src = url;
    });

    const surface = document.createElement("canvas");
    surface.width = Math.max(1, Math.round(width * dpr));
    surface.height = Math.max(1, Math.round(height * dpr));
    const ctx = surface.getContext("2d", { alpha: false });
    if (ctx === null) {
      throw new Error("导出失败：离屏 canvas 取不到 2D 上下文");
    }
    // 矢量快照按 dpr 放大重画，比先画小图再放大清晰
    ctx.scale(dpr, dpr);
    ctx.drawImage(image, 0, 0, width, height);

    return await createImageBitmap(surface);
  } finally {
    host.remove();
  }
}

/**
 * 单帧渲染入参（T39-b2）：文档由宿主绑进 `resolveFrame`，这里只要目标尺寸与画布。
 * `canvas` 的宽高会被 `width` / `height` 覆盖，`background` 等其余字段原样使用。
 */
export interface RenderFrameAtOptions {
  /** 画布档（导出档与文档档的像素尺寸不同，元素相对坐标不变） */
  readonly canvas: Canvas;
  readonly width: number;
  readonly height: number;
  readonly dpr: number;
  readonly resolveFrame: ResolveFrame;
  readonly resolveAsset?: ((url: string) => string) | undefined;
  /** 视频层连线；不传即本帧没有视频帧（视频层走显式降级） */
  readonly video?: PaintVideoInput | undefined;
}

/**
 * 只画一帧（T39-b2）：与 `renderToCanvas` **共用同一条光栅化路径**
 * （`buildFrameMarkup` + `paintFrame`），只是跳过 `planFrames`，直接对给定 t 求值。
 *
 * 存在的理由：播放页走 `SceneRenderer` 直挂、导出走 SVG 快照，两条通路必须能被
 * 摆到同一 t 上逐像素比对（P5 判据）；没有这个入口就只能拿 `renderToCanvas` 的
 * fps 序列去"碰"目标 t，等于用取整误差去比像素。
 *
 * 位图所有权移交调用方，用完请自行 close()。
 */
export async function renderFrameAt(
  t: number,
  options: RenderFrameAtOptions,
): Promise<ImageBitmap> {
  if (!Number.isInteger(t) || t < 0) {
    throw new Error(`renderFrameAt：t 必须是 ≥0 的整数毫秒，收到 ${String(t)}`);
  }
  const { canvas, width, height, dpr, resolveFrame } = options;
  const exportCanvas: Canvas = { ...canvas, width, height };
  const target = resolveFrame(t);
  const markup =
    target === null
      ? buildEmptyFrameMarkup(exportCanvas)
      : buildFrameMarkup(target, exportCanvas, options.resolveAsset ?? ((url) => url));
  return paintFrame({
    markup,
    width,
    height,
    dpr,
    ...(options.video === undefined ? {} : { video: options.video }),
  });
}
