/**
 * 素材上传（`AST-02`）：data 层早就拆好了三段（`beginAssetUpload` 插 pending 行 →
 * 客户端直传 → `commitAssetUpload` 置 ready），但界面一直没有入口 ——
 * 于是素材库只能"列 / 插 / 删"已有素材，**新的进不来**。这一层补两件事：
 *
 * 1. `planAssetUpload`：**上传前**的判断（空文件 / 超限 / 类型）。放在上传之前，
 *    因为这三类错误在 `beginAssetUpload` 里只会变成"插了一行再失败"——留下一条
 *    pending 记录，用户回到列表看不到它，却在库里占了一行，下次同名上传还会撞 `storage_path` 唯一。
 * 2. `uploadAsset`：**顺序**与**失败语义**。三段的顺序不能换，理由写在函数里。
 *
 * 只收音频：素材库这一屏现在只服务时间轴上的音频条（`audio.add` 的唯一消费方）。
 * 图片/视频收进来也没有拖上画布的入口，只会让人以为"能拖"，所以直接拒并说清原因。
 */
import type { Asset, AssetSummary, DataResult } from "@repo/data";

/** 单条素材上限 50MB：无私钥直传走浏览器，再大就要分块；这一版不做分块 */
export const MAX_ASSET_BYTES = 50 * 1024 * 1024;

/** 只收音频。前缀比较，不列白名单——`audio/wav`、`audio/mpeg`、`audio/webm` 都该进 */
export const ASSET_MIME_PREFIX = "audio/";

export type UploadPlan = { readonly ok: true; readonly fileName: string } | { readonly ok: false; readonly reason: string };

export function planAssetUpload(input: {
  readonly fileName: string;
  readonly mimeType: string;
  readonly byteSize: number;
}): UploadPlan {
  const fileName = input.fileName.trim();
  if (fileName === "") return { ok: false, reason: "文件没有名字，无法在素材库里认出它" };
  if (input.byteSize <= 0) return { ok: false, reason: "文件是空的（0 字节），传上去也没有声音" };
  if (input.byteSize > MAX_ASSET_BYTES) {
    const mb = (input.byteSize / 1024 / 1024).toFixed(1);
    return {
      ok: false,
      reason: `文件 ${mb}MB 超过单条上限 ${String(MAX_ASSET_BYTES / 1024 / 1024)}MB，先压缩或切成两段`,
    };
  }
  if (!input.mimeType.startsWith(ASSET_MIME_PREFIX)) {
    return {
      ok: false,
      reason: `只收音频（${ASSET_MIME_PREFIX}*）：素材库这一屏只服务时间轴上的音频条，图片/视频还没有拖进画布的入口`,
    };
  }
  return { ok: true, fileName };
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
    meta: { readonly width: number; readonly height: number },
  ) => Promise<DataResult<Asset>>;
  /** 直传：把字节 PUT 到签名地址。返回非 2xx 即失败 */
  readonly putFile: (url: string, file: File) => Promise<{ readonly ok: boolean; readonly status?: number }>;
}

/**
 * 顺序是：**先插 pending 行 → 直传 → 再 commit**。三条不能换，理由逐条：
 *
 * - 先插行：`storage_path` 由服务端生成（`<projectId>/<assetId>/<fileName>`），Client 拿不到
 *   这个路径就没法直传；同时它给了我们一个可重试的把手。
 * - 直传失败**绝不 commit**：commit 会把 pending 行置成 ready（`ready_at_ms`），
 *   而对象根本没上传——于是列表里出现一条"已就绪"的素材，点插入时 404。这比留在 pending 更糟：
 *   pending 行至少不会被 `listAssets`（它带 `ready_at_ms is not null`）选出来骗人。
 * - commit 失败就报错，让用户重试：行仍在 pending，重试是安全的。
 *
 * `width/height` 传 0：音频没有像素尺寸，而 `commitAssetUpload` 的 meta 要求这两个数是必填。
 * `durationMs` **不传**——浏览器不解码音频，硬猜时长会让 `planAudioInsertion` 拿一个错值去算
 * 插入区间；宁可留空、让列表显示"时长未知"，等 `T38` 的转码链路回来再填。
 */
export async function uploadAsset(
  file: File,
  io: UploadIo,
): Promise<DataResult<{ readonly assetId: string }>> {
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

  const committed = await io.commit(begun.data.assetId, { width: 0, height: 0 });
  if (!committed.ok) return committed;
  return { ok: true, data: { assetId: begun.data.assetId } };
}

/** 列表里怎么称呼一条"刚传上来但还没解码"的素材 */
export function uploadedNote(asset: AssetSummary): string {
  return asset.durationMs === undefined ? "已上传，时长未知（待转码）" : "已上传";
}
