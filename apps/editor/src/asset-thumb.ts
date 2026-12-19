/**
 * 缩略图生成（`T38-a`，docs 141 D1 / D2）。
 *
 * 只做一件事：**把本地 File 变成一张 320px 的 webp Blob**，对象路径由调用方拼
 * （`<projectId>/<assetId>/thumb.webp`，见 `packages/data` 的 `assetThumbPath`）。
 *
 * 三条设计取舍，都是踩过的判断：
 *
 * 1. **在浏览器里生成，不做服务端转码。** 图片走 `createImageBitmap`，视频抽 0.1s 那一帧，
 *    两者最后都画到 canvas 上编码成 webp。这一版没有 worker、没有 ffmpeg.wasm、没有 Edge
 *    Function 运行时；一张 320px 缩略图用现成能力 30ms 内出得来。**明确不做**格式转码
 *    （mp4→webm），导出走的是播放页 WebCodecs，取材不需要转码。
 * 2. **3 秒超时，超时当没有。** 4K 视频首帧解码偶尔会卡十几秒；缩略图只是列表观感，
 *    不能把整个上传流程挂住，也不能让用户看到"上传中"一直转。超时返回 `null`，
 *    面板降级成类型图标。
 * 3. **失败一律返回 `null`，绝不抛。** 缩略图失败不该阻断"素材已经传上去了"这个事实——
 *    调用方拿到 `null` 继续提交，库里那条素材是完整可用的。
 *
 * 为什么不从公网 URL 重新解码生成：`/object/public/...` 与 dev server 不同源，
 * canvas 会被 taint，`toBlob` 直接 SecurityError。所以只处理手上的 File。
 */

/** 缩略图最长边（px）。320 够在高 DPI 的网格里显示 160 宽的卡片 */
export const THUMB_MAX_EDGE = 320;
/** 超时上限：超过就当失败，别让列表卡在上传态 */
export const THUMB_TIMEOUT_MS = 3000;
/** 编码格式与质量：webp 在 320px 下 0.8 已经看不出块 */
export const THUMB_MIME = "image/webp";
export const THUMB_QUALITY = 0.8;
/** 对象文件名。目录由 `(projectId, assetId)` 决定，文件名固定，避免列表要存额外字段 */
export const THUMB_FILE_NAME = "thumb.webp";
/** 视频抽帧位置：太靠 0 会拿到黑场，0.1s 是"有内容的第一帧"的经验值 */
export const VIDEO_SEEK_SECONDS = 0.1;

export interface ThumbSize {
  readonly width: number;
  readonly height: number;
}

/**
 * 等比缩到最长边不超过 `maxEdge`。**纯函数**，也是这个文件里唯一能脱离 DOM 测的部分。
 *
 * 返回 `null` 的情形必须显式（0 宽、0 高、非有限数）：`canvas` 尺寸为 0 时 `toBlob`
 * 返回 `null`，如果不提前拦，失败点会漂到下游、报一个"缩略图为空"的糊涂错。
 */
export function thumbSize(width: number, height: number, maxEdge: number = THUMB_MAX_EDGE): ThumbSize | null {
  if (!Number.isFinite(width) || !Number.isFinite(height)) return null;
  if (width <= 0 || height <= 0) return null;
  if (maxEdge <= 0) return null;
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  return {
    // 至少 1 像素：1×1 的素材缩到 0 会让 canvas 无法编码
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** 这个 MIME 是不是我们能出缩略图的类型（音频没有画面，直接跳过） */
export function isThumbnailable(mimeType: string): boolean {
  return mimeType.startsWith("image/") || mimeType.startsWith("video/");
}

/**
 * 从本地文件生成缩略图。**任何失败都是 `null`**：不支持的 MIME、环境缺
 * `createImageBitmap`（jsdom）、解码失败、超时——调用方只需要判 null。
 */
export async function makeThumbnail(file: File, timeoutMs: number = THUMB_TIMEOUT_MS): Promise<Blob | null> {
  if (!isThumbnailable(file.type)) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      resolve(null);
    }, timeoutMs);
  });
  try {
    const work = file.type.startsWith("video/") ? videoThumb(file) : imageThumb(file);
    return await Promise.race([work, timeout]);
  } catch {
    return null;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

async function imageThumb(file: File): Promise<Blob | null> {
  // jsdom 没有 createImageBitmap：显式判，别让 "not a function" 抛到调用方
  if (typeof createImageBitmap !== "function") return null;
  const bitmap = await createImageBitmap(file);
  try {
    return await drawToBlob(bitmap, bitmap.width, bitmap.height);
  } finally {
    bitmap.close();
  }
}

async function videoThumb(file: File): Promise<Blob | null> {
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "metadata";
  video.src = url;
  try {
    // loadeddata 才保证"这一帧能画"，loadedmetadata 只保证尺寸已知
    await once(video, "loadeddata");
    const duration = Number.isFinite(video.duration) ? video.duration : 0;
    video.currentTime = duration > 0 ? Math.min(VIDEO_SEEK_SECONDS, duration / 2) : VIDEO_SEEK_SECONDS;
    await once(video, "seeked");
    return await drawToBlob(video, video.videoWidth, video.videoHeight);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** 一次性等一个事件；`error` 一律 reject，由上层 catch 成 null */
function once(target: HTMLVideoElement, event: "loadeddata" | "seeked"): Promise<void> {
  return new Promise((resolve, reject) => {
    const onDone = (): void => {
      target.removeEventListener(event, onDone);
      target.removeEventListener("error", onFail);
      resolve();
    };
    const onFail = (): void => {
      target.removeEventListener(event, onDone);
      target.removeEventListener("error", onFail);
      reject(new Error("media decode failed"));
    };
    target.addEventListener(event, onDone, { once: true });
    target.addEventListener("error", onFail, { once: true });
  });
}

/** 画到 canvas 再编码。`sourceWidth/Height` 是原始像素尺寸，缩放由 `thumbSize` 决定 */
async function drawToBlob(source: CanvasImageSource, width: number, height: number): Promise<Blob | null> {
  const size = thumbSize(width, height);
  if (size === null) return null;
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext("2d");
  if (ctx === null) return null;
  ctx.drawImage(source, 0, 0, size.width, size.height);
  return new Promise<Blob | null>((resolve) => {
    canvas.toBlob((blob) => {
      resolve(blob);
    }, THUMB_MIME, THUMB_QUALITY);
  });
}
