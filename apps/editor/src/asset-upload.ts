/**
 * 素材上传（`AST-02` → `T38-a`）：data 层早就拆好了三段（`beginAssetUpload` 插 pending 行 →
 * 客户端直传 → `commitAssetUpload` 置 ready）。这一层管三件事：
 *
 * 1. `planAssetUpload`：**上传前**的判断（空文件 / 超限 / 类型）。放在上传之前，
 *    因为这三类错误在 `beginAssetUpload` 里只会变成"插了一行再失败"——留下一条
 *    pending 记录，用户回到列表看不到它，却在库里占了一行，下次同名上传还会撞 `storage_path` 唯一。
 * 2. `readAssetMetadata`：**先拿到宽高/时长再 commit**。`assets` 表有这三列，
 *    `commitAssetUpload` 也收它们；传个 `0×0` 进去等于给后面留一条永远渲染不对的数据
 *    （图片按 0×0 装框会塌成一团）。读不出来就**拒绝上传**，而不是猜。
 * 3. `uploadAsset`：**顺序**与**失败语义**。顺序不能换，理由写在函数里。
 *
 * 收哪些类型（docs 141 D3 之后）：`audio/*`、`image/*`、`video/*` 全进。音频只进时间轴，
 * 图片/视频进画布——插入路径归 `T38-b`，这一刀先保证"进得来、看得见"。
 */
import type { Asset, AssetSummary, DataResult } from "@repo/data";

/** 单条素材上限 50MB：无私钥直传走浏览器，再大就要分块；这一版不做分块 */
export const MAX_ASSET_BYTES = 50 * 1024 * 1024;

/**
 * 允许的 MIME 前缀。前缀比较，不列白名单——`image/jpeg`、`image/webp`、`video/quicktime`
 * 都该进；写成白名单会在遇到 HEIC / mp4 的变体时莫名其妙拒掉。
 */
export const ASSET_MIME_PREFIXES = ["audio/", "image/", "video/"] as const;

/** 兼容旧引用：历史上这个常量是单个字符串 */
export const ASSET_MIME_PREFIX = ASSET_MIME_PREFIXES[0];

/** 允许的扩展名兜底：有些系统给 `.mov` 的 `type` 是空串，MIME 判不了就按文件名再判一次 */
const ASSET_EXTENSIONS = [".wav", ".mp3", ".m4a", ".aac", ".ogg", ".webm", ".png", ".jpg", ".jpeg", ".webp", ".gif", ".avif", ".mp4", ".mov", ".m4v"] as const;

export type UploadPlan = { readonly ok: true; readonly fileName: string } | { readonly ok: false; readonly reason: string };

/** 类型判定：先看 MIME 前缀，MIME 为空（拖拽/部分系统）时看扩展名 */
export function isSupportedAsset(fileName: string, mimeType: string): boolean {
  if (ASSET_MIME_PREFIXES.some((prefix) => mimeType.startsWith(prefix))) return true;
  if (mimeType !== "") return false;
  const lower = fileName.toLowerCase();
  return ASSET_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

export function planAssetUpload(input: {
  readonly fileName: string;
  readonly mimeType: string;
  readonly byteSize: number;
}): UploadPlan {
  const fileName = input.fileName.trim();
  if (fileName === "") return { ok: false, reason: "文件没有名字，无法在素材库里认出它" };
  if (input.byteSize <= 0) return { ok: false, reason: "文件是空的（0 字节），传上去也没有内容" };
  if (input.byteSize > MAX_ASSET_BYTES) {
    const mb = (input.byteSize / 1024 / 1024).toFixed(1);
    return {
      ok: false,
      reason: `文件 ${mb}MB 超过单条上限 ${String(MAX_ASSET_BYTES / 1024 / 1024)}MB，先压缩或切成两段`,
    };
  }
  if (!isSupportedAsset(fileName, input.mimeType)) {
    return {
      ok: false,
      reason: `只收音频 / 图片 / 视频（${ASSET_MIME_PREFIXES.join("、")}*），这个文件是 ${input.mimeType === "" ? "未知类型" : input.mimeType}`,
    };
  }
  return { ok: true, fileName };
}

/**
 * 读元数据的硬超时。为什么要它：`loadedmetadata` 在编解码不支持的文件上**可能永远不触发**
 * （浏览器既不报错也不加载），没有超时就是一个永转的「正在上传」。3s 与缩略图同一档。
 */
export const METADATA_TIMEOUT_MS = 3000;

/** 素材的尺寸/时长。音频没有像素尺寸，用 0 表示（`assets` 表的 width/height 是 not null） */
export interface AssetMetadata {
  readonly width: number;
  readonly height: number;
  readonly durationMs?: number;
}

/**
 * 读元数据。**读不出来返回 null，由调用方拒绝上传**。
 *
 * 三种类型三条路：图片 `createImageBitmap`；视频 `<video>` 的 `loadedmetadata`；
 * 音频 `<audio>` 的 `loadedmetadata`。都不依赖服务端。
 */
export async function readAssetMetadata(file: File): Promise<AssetMetadata | null> {
  try {
    if (file.type.startsWith("image/")) return await imageMetadata(file);
    if (file.type.startsWith("video/")) return await mediaMetadata(file, "video");
    if (file.type.startsWith("audio/")) return await mediaMetadata(file, "audio");
    return null;
  } catch {
    return null;
  }
}

async function imageMetadata(file: File): Promise<AssetMetadata | null> {
  if (typeof createImageBitmap !== "function") return null;
  const bitmap = await createImageBitmap(file);
  try {
    if (bitmap.width <= 0 || bitmap.height <= 0) return null;
    return { width: bitmap.width, height: bitmap.height };
  } finally {
    bitmap.close();
  }
}

async function mediaMetadata(file: File, kind: "audio" | "video"): Promise<AssetMetadata | null> {
  const url = URL.createObjectURL(file);
  const el = kind === "video" ? document.createElement("video") : document.createElement("audio");
  el.preload = "metadata";
  el.src = url;
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error("metadata timeout"));
      }, METADATA_TIMEOUT_MS);
      const ok = (): void => {
        cleanup();
        resolve();
      };
      const fail = (): void => {
        cleanup();
        reject(new Error("metadata failed"));
      };
      const cleanup = (): void => {
        clearTimeout(timer);
        el.removeEventListener("loadedmetadata", ok);
        el.removeEventListener("error", fail);
      };
      el.addEventListener("loadedmetadata", ok, { once: true });
      el.addEventListener("error", fail, { once: true });
    });
    const duration = Number.isFinite(el.duration) && el.duration > 0 ? Math.round(el.duration * 1000) : undefined;
    if (kind === "audio") return { width: 0, height: 0, ...(duration === undefined ? {} : { durationMs: duration }) };
    const video = el as HTMLVideoElement;
    if (video.videoWidth <= 0 || video.videoHeight <= 0) return null;
    return { width: video.videoWidth, height: video.videoHeight, ...(duration === undefined ? {} : { durationMs: duration }) };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** 三段各自的最小契约，注入进来是为了能在单测里按任意一步失败 */
export interface UploadIo {
  readonly begin: (input: {
    readonly fileName: string;
    readonly mimeType: string;
    readonly byteSize: number;
  }) => Promise<DataResult<{ readonly assetId: string; readonly uploadUrl: string }>>;
  readonly commit: (
    assetId: string,
    meta: AssetMetadata,
  ) => Promise<DataResult<Asset>>;
  /** 直传：把字节 PUT 到签名地址。返回非 2xx 即失败 */
  readonly putFile: (url: string, file: File) => Promise<{ readonly ok: boolean; readonly status?: number }>;
  /**
   * 缩略图上传（可选）。**失败不阻断**：素材本身已经传好了，缺一张图只是列表难看。
   * 缺省时整步跳过——单测与不需要缩略图的宿主不必实现它。
   */
  readonly putThumb?: (assetId: string, blob: Blob) => Promise<{ readonly ok: boolean; readonly status?: number }>;
  /** 元数据读取（可选）：默认走浏览器 DOM；单测注入固定值 */
  readonly readMeta?: (file: File) => Promise<AssetMetadata | null>;
  /** 缩略图生成（可选）：默认 `makeThumbnail`；单测注入固定 Blob 或 null */
  readonly makeThumb?: (file: File) => Promise<Blob | null>;
}

/**
 * 顺序是：**先插 pending 行 → 直传 → 缩略图 → 再 commit**。四条不能换，理由逐条：
 *
 * - 先插行：`storage_path` 由服务端生成（`<projectId>/<assetId>/<fileName>`），Client 拿不到
 *   这个路径就没法直传；同时它给了我们一个可重试的把手。
 * - 直传失败**绝不 commit**：commit 会把 pending 行置成 ready（`ready_at_ms`），
 *   而对象根本没上传——于是列表里出现一条"已就绪"的素材，点插入时 404。这比留在 pending 更糟：
 *   pending 行至少不会被 `listAssets`（它带 `ready_at_ms is not null`）选出来骗人。
 * - 缩略图在 commit **之前**：commit 之后素材立刻出现在列表里，此时缩略图还没传完，
 *   用户会看到"有素材但没图"的一瞬间，然后再跳一下。放在前面则要么图在、要么降级成图标。
 * - 元数据在读不出来时**直接失败**（不 commit）：`width/height` 传 0 会留下一条永远渲染不对的行。
 */
export interface UploadOutcome {
  readonly assetId: string;
  /** 原文件传上去了，但缩略图没成（生成失败/上传失败）。列表会降级成类型图标 */
  readonly thumbFailed?: true;
}

export async function uploadAsset(file: File, io: UploadIo): Promise<DataResult<UploadOutcome>> {
  const readMeta = io.readMeta ?? readAssetMetadata;
  const meta = await readMeta(file);
  if (meta === null) {
    return {
      ok: false,
      error: {
        code: "VALIDATION",
        message: `读不出「${file.name}」的尺寸（视频/图片可能是编码不被支持），换一个文件或先转码再传`,
      },
    };
  }

  const begun = await io.begin({ fileName: file.name, mimeType: file.type, byteSize: file.size });
  if (!begun.ok) return begun;

  const put = await io.putFile(begun.data.uploadUrl, file);
  if (!put.ok) {
    return {
      ok: false,
      error: {
        code: "NETWORK",
        message: `上传中断（HTTP ${String(put.status ?? "?")}）：文件没有到存储，库里那条记录仍是"未就绪"，可以直接重试`,
      },
    };
  }

  // 缩略图：只在宿主给了 putThumb 时才做。任何失败都只是"少一张图"，不影响提交；
  // 但要如实告诉调用方（`thumbFailed`），否则用户看到列表里没图会以为上传坏了
  let thumbFailed = false;
  if (io.putThumb !== undefined) {
    const makeThumb = io.makeThumb ?? ((f: File) => makeThumbnailFor(f));
    const thumb = await makeThumb(file);
    if (thumb === null) {
      thumbFailed = isThumbnailableType(file.type);
    } else {
      const put = await io.putThumb(begun.data.assetId, thumb);
      thumbFailed = !put.ok;
    }
  }

  const committed = await io.commit(begun.data.assetId, meta);
  if (!committed.ok) return committed;
  return thumbFailed
    ? { ok: true, data: { assetId: begun.data.assetId, thumbFailed: true } }
    : { ok: true, data: { assetId: begun.data.assetId } };
}

/** 默认缩略图实现单独包一层：`asset-thumb.ts` 只在真要用时才拉进来（首包体积） */
async function makeThumbnailFor(file: File): Promise<Blob | null> {
  const mod = await import("./asset-thumb.ts");
  return mod.makeThumbnail(file);
}

/** 音频本来就没有缩略图，不能算失败（否则每次传音频都会报"缩略图失败"） */
function isThumbnailableType(mimeType: string): boolean {
  return mimeType.startsWith("image/") || mimeType.startsWith("video/");
}

/** 列表里怎么称呼一条"刚传上来但还没解码"的素材 */
export function uploadedNote(asset: AssetSummary): string {
  return asset.durationMs === undefined ? "已上传，时长未知" : "已上传";
}
