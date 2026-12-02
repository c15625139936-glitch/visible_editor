/**
 * 离屏导出入口（X07，02 第 5.5 节签名 + 第 9.2 节 DOM 快照方案）。
 *
 * 三步，且只有这三步：
 *   planFrames → 逐帧 mountFrame(t)（建树标记 + 光栅化）→ await onFrame(t, bitmap)
 *
 * 两条硬纪律：
 * - **时间只来自 engine**。全局毫秒 → 场景 + 局部毫秒的换算由注入的 `resolveFrame`
 *   完成（宿主里就是 `locateFrame` + `resolveScene` 两行，文档由宿主柯里化绑好，
 *   CHG-017）。本文件不做任何三层换算，也不新增第二套求值（C3）。
 * - **绘制只有一棵树**。标记由 `<SceneRenderer>` 生成，与编辑画布、播放页同源；
 *   这里只负责把它光栅化成位图，不另画一遍（02 第 9.2 节否决逐元素自绘的原因）。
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
import { planFrames, totalDuration } from "./frames";

const SVG_NS = "http://www.w3.org/2000/svg";
const XHTML_NS = "http://www.w3.org/1999/xhtml";
const SVG_BLOB_TYPE = "image/svg+xml;charset=utf-8";

/** 一帧要画什么：命中场景 + 该场景在 localT 时刻的快照（snapshot 与 engine 的 SceneSnapshot 结构一致） */
export interface FrameTarget {
  scene: Scene;
  snapshot: RenderSnapshot;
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

/** 光栅化入参：已建好的静态标记 + 目标像素尺寸 */
export interface PaintInput {
  markup: string;
  /** 逻辑导出宽（CSS 像素）；位图实际宽为 width · dpr */
  width: number;
  height: number;
  dpr: number;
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

/** 把一帧画成静态标记。与 SceneRenderer 共用同一棵组件树，不带任何交互层 */
function buildFrameMarkup(
  target: FrameTarget,
  canvas: Canvas,
  resolveAsset: (url: string) => string,
): string {
  return renderToStaticMarkup(
    <SceneRenderer
      scene={target.scene}
      snapshot={target.snapshot}
      canvas={canvas}
      resolveAsset={resolveAsset}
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

  for (const t of frames) {
    if (signal?.aborted) return;

    const target = resolveFrame(t);
    // null 走"空帧保时序"：造同尺寸背景色块照常回调，既不 continue 丢帧也不抛错中断
    const markup =
      target === null
        ? buildEmptyFrameMarkup(exportCanvas)
        : buildFrameMarkup(target, exportCanvas, resolveAsset);
    if (signal?.aborted) return;

    const bitmap = await paintFrame({ markup, width, height, dpr });
    if (signal?.aborted) {
      bitmap.close();
      return;
    }

    await onFrame(t, bitmap);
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
 * video 单独处理：先把当前帧 drawImage 到 canvas，再用 <img> 位图贴回树，
 * 不让 <video> 进 foreignObject（那里的 video 兼容性问题成谜）。
 *
 * 注意：这里画的是元素**当前持有**的那一帧（预取副本的首帧或 poster）。
 * "第 t 毫秒对应视频内部第几秒"属媒体时钟，由 engine 求值给出，不在 renderer 里算；
 * 该字段（如 ResolvedElement 上的媒体时间）落地前，导出只能用首帧 / poster。
 */
async function replaceVideosWithBitmaps(root: HTMLElement): Promise<void> {
  for (const video of [...root.querySelectorAll("video")]) {
    const box = video.getBoundingClientRect();
    const drawWidth = Math.max(1, Math.round(box.width));
    const drawHeight = Math.max(1, Math.round(box.height));
    const fit = video.style.objectFit || "cover";

    let src: string | null = null;
    if (video.readyState >= 2) {
      const surface = document.createElement("canvas");
      surface.width = drawWidth;
      surface.height = drawHeight;
      const ctx = surface.getContext("2d");
      if (ctx === null) {
        throw new Error("导出失败：离屏 canvas 取不到 2D 上下文");
      }
      try {
        ctx.drawImage(video, 0, 0, drawWidth, drawHeight);
        src = surface.toDataURL("image/png");
      } catch (error) {
        // 跨域视频会污染 canvas：这正是 02 第 9.2 节要求导出走预取本地副本的原因
        throw new Error(
          `导出失败：视频帧无法读取，素材需同源或已预取为本地副本（${String(error)}）`,
        );
      }
    } else if (video.poster) {
      src = video.poster;
    }

    if (src === null) {
      // 既没解码好也没 poster：留同尺寸的空位，保持这一帧的其余内容照画
      video.replaceWith(document.createElement("span"));
      continue;
    }

    const image = document.createElement("img");
    image.src = src;
    image.alt = "";
    image.setAttribute(
      "style",
      `display:block;width:100%;height:100%;object-fit:${fit}`,
    );
    video.replaceWith(image);
    try {
      await image.decode();
    } catch {
      // 显式降级：位图读不出来就让它留空，整帧继续
    }
  }
}

/** 生产实现：DOM 快照 → SVG foreignObject → ImageBitmap */
async function paintDomSnapshot(input: PaintInput): Promise<ImageBitmap> {
  const { markup, width, height, dpr } = input;
  const objectUrls: string[] = [];

  const host = document.createElement("div");
  host.setAttribute("data-role", "export-frame");
  // 必须真正参与布局：getBoundingClientRect / clientWidth 才有值，
  // 所以用视口外定位，不能用 display:none
  host.style.cssText = `position:fixed;left:-100000px;top:0;width:${width}px;height:${height}px;overflow:hidden;`;
  host.innerHTML = markup;
  document.body.appendChild(host);

  try {
    await decodeImages(host);
    await replaceVideosWithBitmaps(host);

    const svg =
      `<svg xmlns="${SVG_NS}" width="${width}" height="${height}" ` +
      `viewBox="0 0 ${width} ${height}">` +
      `<foreignObject width="100%" height="100%">` +
      `<div xmlns="${XHTML_NS}" style="width:${width}px;height:${height}px;overflow:hidden;">` +
      `${host.innerHTML}</div></foreignObject></svg>`;

    const url = URL.createObjectURL(new Blob([svg], { type: SVG_BLOB_TYPE }));
    objectUrls.push(url);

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
    for (const url of objectUrls) URL.revokeObjectURL(url);
    host.remove();
  }
}
