/**
 * `P-06` 导出静帧：把「当前这一幕」按画布原始分辨率拍成 PNG。
 *
 * 为什么和「导出视频」一样住在播放页：两者要的是同一件事——**离屏、按文档重新光栅化一遍**，
 * 而那条路径（`renderFrameAt` → SVG 快照 → canvas）只在渲染侧存在。编辑器负责"用哪份文档、
 * 定格在哪一毫秒"编进 URL（`apps/editor/src/export-link.ts`），播放页负责真的画出来。
 *
 * 三条口径：
 * 1. **原始分辨率，不受预览缩放与 DPR 影响**：`width/height` 取 `doc.canvas` 并取整，
 *    `dpr` 恒为 1。用户要的是"画布多大就多大"，屏幕上缩放多少与像素数无关；
 * 2. **下载开关同样管静帧**：公开页关掉下载后，`?still=1` 也必须被拦——
 *    否则"关掉下载"只挡住了视频，PNG 仍是一份完整作品，等于没关；
 * 3. 产物名带 `t` 与尺寸：同一个作品不同时刻导出多张时，文件名自己就能区分，
 *    不靠浏览器自动加 `(1)(2)`。
 */
import { renderFrameAt } from "@repo/renderer";
import type { RenderFrameAtOptions } from "@repo/renderer";
import type { Doc } from "@repo/schema";

/** 播放页认的开关：存在且等于 `1` 才导出静帧（`still=true` 一律当没写） */
export const STILL_PARAM = "still";
export const STILL_PARAM_ON = "1";

export function readStillIntent(search: string): boolean {
  return (new URLSearchParams(search).get(STILL_PARAM) ?? "") === STILL_PARAM_ON;
}

export interface StillSize {
  readonly width: number;
  readonly height: number;
}

/**
 * 导出像素尺寸：四舍五入 + 至少 1px。
 *
 * 0 宽高会让 `toBlob` 直接失败（`asset-thumb.ts` 里踩过同一条），
 * 所以这里夹住而不是把非法值传下去。
 */
export function stillPixelSize(canvas: { readonly width: number; readonly height: number }): StillSize {
  return {
    width: Math.max(1, Math.round(canvas.width)),
    height: Math.max(1, Math.round(canvas.height)),
  };
}

/** `still-t1200-1280x720.png`：时刻与尺寸都在名字里，多张不会互相覆盖 */
export function stillFileName(tMs: number, size: StillSize): string {
  return `still-t${String(Math.round(tMs))}-${String(size.width)}x${String(size.height)}.png`;
}

export interface RenderStillOptions {
  readonly doc: Doc;
  /** 定格时刻（毫秒）；由调用方决定"当前"是哪一毫秒 */
  readonly tMs: number;
  readonly resolveFrame: RenderFrameAtOptions["resolveFrame"];
  readonly resolveAsset?: RenderFrameAtOptions["resolveAsset"];
}

export interface StillDeps {
  /** 只为用例能替换掉真光栅化；默认就是渲染侧那一条 */
  readonly render?: typeof renderFrameAt;
  /** PNG 编码：默认走离屏 canvas 的 `toBlob` */
  readonly encode?: (bitmap: ImageBitmap, size: StillSize) => Promise<Blob>;
}

export interface StillResult {
  readonly blob: Blob;
  readonly width: number;
  readonly height: number;
}

/** 把一张位图编码成 PNG。跨域素材会污染 canvas，`toBlob` 交回 null，这里翻成人看得懂的错。 */
async function encodePng(bitmap: ImageBitmap, size: StillSize): Promise<Blob> {
  const surface = document.createElement("canvas");
  surface.width = size.width;
  surface.height = size.height;
  const ctx = surface.getContext("2d");
  if (ctx === null) throw new Error("导出静帧失败：离屏 canvas 取不到 2D 上下文");
  ctx.drawImage(bitmap, 0, 0, size.width, size.height);
  return await new Promise<Blob>((resolve, reject) => {
    surface.toBlob((blob) => {
      if (blob === null) {
        reject(new Error("导出静帧失败：PNG 编码没拿到数据（画布可能被跨域素材污染）"));
        return;
      }
      resolve(blob);
    }, "image/png");
  });
}

/**
 * 画一帧并编码成 PNG。位图所有权在这里收口：无论编码成功还是抛错都 `close()`
 * ——导出一次却漏一张位图，长时间批量导出就是内存泄漏。
 */
export async function renderStillBlob(
  options: RenderStillOptions,
  deps: StillDeps = {},
): Promise<StillResult> {
  const render = deps.render ?? renderFrameAt;
  const encode = deps.encode ?? encodePng;
  const size = stillPixelSize(options.doc.canvas);
  const bitmap = await render(options.tMs, {
    canvas: options.doc.canvas,
    width: size.width,
    height: size.height,
    // 原始分辨率：固定 1，不跟设备的 devicePixelRatio 走
    dpr: 1,
    resolveFrame: options.resolveFrame,
    ...(options.resolveAsset === undefined ? {} : { resolveAsset: options.resolveAsset }),
  });
  try {
    const blob = await encode(bitmap, size);
    return { blob, width: size.width, height: size.height };
  } finally {
    bitmap.close();
  }
}

/** 触发浏览器下载。与视频导出同一套做法，不额外引入依赖。 */
export function saveBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => { URL.revokeObjectURL(url); }, 5000);
}

/** 静帧这一行的文案：尺寸/时刻/字节数都要露出来，否则用户无法判断"导出的是不是我要的那一帧" */
export function stillLineText(result: StillResult & { readonly tMs: number; readonly fileName: string }): string {
  return `still=${String(result.width)}x${String(result.height)} t=${String(Math.round(result.tMs))} bytes=${String(result.blob.size)} file=${result.fileName}`;
}
