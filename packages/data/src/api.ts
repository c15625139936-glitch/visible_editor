/**
 * data 层的对外形状（T04 / CHG-029）：**只冻结签名，不写实现**。
 *
 * 15 个方法按资源分组：项目 4 / 文档 5 / 素材 6（D4；T41 给文档加了 3 个版本历史方法），读写分开，不设万能 save。
 * 一律以 `DataResult<T>` 承载成败（定义见 errors），不抛异常（D1）。
 * 时间字段一律整数毫秒、以 `Ms` 结尾（D3）。
 * 素材上传两段式：`beginAssetUpload` → 客户端直传 → `commitAssetUpload`（D5）；
 * 签名 URL 独立走 `getAssetUrl`（D6）。
 * `DataDeps` 只留一个可注入的 `now`，不提前绑定任何后端客户端（D7）。
 */
import type { Doc } from "@repo/schema";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { DataResult } from "./errors";

export type ProjectId = string;
export type AssetId = string;

export type Project = {
  readonly id: ProjectId;
  readonly name: string;
  readonly canvas: { readonly width: number; readonly height: number };
  readonly updatedAtMs: number;
};

export type ProjectSummary = {
  readonly id: ProjectId;
  readonly name: string;
  readonly updatedAtMs: number;
};

/** T42：回收站保留期。PRD R-03 与 PRJ-05/06 均为 7 天（清单里的「30 天」是漂移）。 */
export const TRASH_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

/** 回收站条目：比项目摘要多一个「何时进的回收站」，界面用它算剩余天数。 */
export type TrashedProjectSummary = {
  readonly id: ProjectId;
  readonly name: string;
  readonly updatedAtMs: number;
  readonly deletedAtMs: number;
};

/** T37：导出目标。与 `EXP-02` 的 720p 用例一一对应，值直接用文件名式，别再翻译一次。 */
export type ExportJobTarget = "webm_1080p" | "webm_720p";

export type ExportJobStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled";

/** EXP-03：单条作品导出上限 5 分钟。超限在**写库之前**拦截，不创建任务。 */
export const EXPORT_MAX_DURATION_MS = 5 * 60 * 1000;

/**
 * 导出任务记录。字段与 renderer 的 `ExportProgress` 对齐（frames_* 三列语义相同：
 * `framesEncoded` 是编码器真的收下的帧数，不是"渲染到第几帧"）。
 * `docVersion` 是创建时钉住的快照版本——`EXP-04` 要求重试复用同一版本。
 */
export type ExportJobRecord = {
  readonly id: string;
  readonly projectId: ProjectId;
  readonly docVersion: number;
  readonly target: ExportJobTarget;
  readonly status: ExportJobStatus;
  readonly framesTotal: number;
  readonly framesEncoded: number;
  readonly framesDropped: number;
  readonly errorReason: string | null;
  readonly storagePath: string | null;
  readonly sizeBytes: number | null;
  readonly attempts: number;
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
};

/** 进度回填：只允许改这几项，`doc_version` 与 `id` 不可被界面改（快照锚点要稳）。 */
export type ExportJobPatch = {
  readonly status?: ExportJobStatus;
  readonly framesTotal?: number;
  readonly framesEncoded?: number;
  readonly framesDropped?: number;
  readonly errorReason?: string | null;
  readonly storagePath?: string | null;
  readonly sizeBytes?: number | null;
};

export type ExportJobSubscription = { readonly unsubscribe: () => void };

/**
 * T36 分享令牌。`token` 是**凭据本身**（随机长串做主键），不是自增 id 再查表——
 * 「id 可枚举 + 令牌另存」会同时留下枚举面和两套一致性。
 * `revokedAtMs` 有值即失效；`expiresAtMs` 留给「限时分享」，null = 不限期。
 *
 * T61 起加了**档位**：`link` 走 `?s=<token>`（7 天 TTL、可撤回），`public` 走
 * `?p=<slug>`（公开页、无 TTL、钉版本）。两档二选一（库里一条有效分享），形状约束见
 * `0009_share_tiers.sql`。
 */
export type ShareTier = "link" | "public";

export type ShareTokenRecord = {
  readonly token: string;
  readonly projectId: ProjectId;
  readonly docVersion: number;
  readonly createdAtMs: number;
  readonly revokedAtMs: number | null;
  readonly expiresAtMs: number | null;
  /** 档位。老行（0009 之前）读出来按 `"link"` 兜底 */
  readonly kind: ShareTier;
  /** 公开页地址里的凭据；`link` 档恒为 null */
  readonly slug: string | null;
  /** 下载开关：false = 播放页不显示/不接受导出 */
  readonly downloadAllowed: boolean;
};

/** slug 长度界：下界 22（base32 下约 110 bit，枚举不现实），上界与 token 一致给 64 */
export const SHARE_SLUG_MIN_LENGTH = 22;
export const SHARE_SLUG_MAX_LENGTH = 64;

/**
 * 两档的形状校验（纯函数，`createShareToken` 落库前调）。
 *
 * 为什么要在这里判一次：库里的 `share_tokens_tier_shape` 是最后一道，但它的报错是
 * Postgres 的 `23514` → `VALIDATION` 一大段英文；界面上要显示的是人能照做的一句话。
 * 两层都留着：这一层给"能看懂"，库那一层给"任何写入者都绕不过"。
 */
export function validateShareDraft(input: {
  readonly kind: ShareTier;
  readonly slug?: string | null;
  readonly expiresAtMs?: number | null;
}): string | null {
  const slug = input.slug ?? null;
  const expiresAtMs = input.expiresAtMs ?? null;
  if (input.kind === "public") {
    if (slug === null) return "公开页必须带 slug（地址里要有一个不可枚举的凭据）";
    if (slug.length < SHARE_SLUG_MIN_LENGTH || slug.length > SHARE_SLUG_MAX_LENGTH) {
      return `slug 长度应在 ${String(SHARE_SLUG_MIN_LENGTH)}..${String(SHARE_SLUG_MAX_LENGTH)} 之间（当前 ${String(slug.length)}）`;
    }
    if (expiresAtMs !== null) return "公开页不设有效期：想让它过几天失效，请用「链接」档";
    return null;
  }
  if (slug !== null) return "链接档不生成 slug：slug 是公开页的地址凭据";
  return null;
}

/** 令牌长度下界。EXP-08 要求枚举 20 个相邻/顺序令牌全部失败，长度是这条判据的第一道保险 */
export const SHARE_TOKEN_MIN_LENGTH = 32;

/**
 * 一条令牌此刻是否可用。撤回/过期都要判，且**不读墙钟**——`nowMs` 由调用方给，
 * 这样 Edge Function 与单测能对同一个时刻得出同一个结论。
 */
export function isShareTokenLive(record: ShareTokenRecord, nowMs: number): boolean {
  if (record.revokedAtMs !== null) return false;
  return record.expiresAtMs === null || record.expiresAtMs > nowMs;
}

export type DocRecord = {
  readonly projectId: ProjectId;
  readonly doc: Doc;
  readonly version: number;
  readonly updatedAtMs: number;
};

/**
 * 版本历史的一条元数据（T41）：只给界面列清单用，不带 payload。
 * 带 payload 的清单会让"看历史"变成一次几十 KB × N 的传输。
 */
export type DocVersionSummary = {
  readonly version: number;
  readonly createdAtMs: number;
};

/** 单条快照（T41）：回滚前要先把它读出来，所以这里必须带 doc。 */
export type DocVersionRecord = {
  readonly projectId: ProjectId;
  readonly version: number;
  readonly doc: Doc;
  readonly createdAtMs: number;
};

export type Asset = {
  readonly id: AssetId;
  readonly projectId: ProjectId;
  readonly fileName: string;
  readonly mimeType: string;
  readonly byteSize: number;
  readonly width: number;
  readonly height: number;
  readonly durationMs?: number;
  readonly createdAtMs: number;
};

export type AssetSummary = Omit<Asset, "durationMs"> & {
  readonly durationMs?: number;
};

/**
 * 缩略图对象路径（docs 141 D2）：**不落库**，由 `(projectId, assetId)` 推导。
 *
 * 为什么是推导而不是新列：`assets` 表已经有 `storage_path` 与宽高时长，缩略图只是同一目录下的
 * 一个固定文件名；加列要配套迁移、RLS 复核、行映射改字段，而"路径能不能推出来"这件事
 * 一条纯函数就能钉死（单测直接测这个函数）。
 */
export function assetThumbPath(projectId: string, assetId: string): string {
  return `${projectId}/${assetId}/thumb.webp`;
}

/**
 * 由"原图的 public URL"推出"同目录缩略图 URL"。纯字符串替换，不查库。
 *
 * 放在这里而不是界面里：路径形状（同目录 + 固定文件名）是数据层的约定，
 * 界面只该拿到"一条 URL"。结尾没有斜杠时 `lastIndexOf("/")` 返回 -1，此时原样返回，
 * 让调用方拿到的仍是可用地址（破图比错地址更容易被发现）。
 */
export function assetThumbUrlFromPublic(publicUrl: string): string {
  const cut = publicUrl.lastIndexOf("/");
  if (cut < 0) return publicUrl;
  return `${publicUrl.slice(0, cut)}/thumb.webp`;
}

/**
 * 由原图的对象路径推出同目录缩略图路径（`<project>/<id>/<file>` -> `<project>/<id>/thumb.webp`）。
 *
 * 为什么从 `storage_path` 推而不是用 `assetThumbPath(projectId, assetId)` 重算：一条素材在桶里
 * 是**两个对象**（原图 + 缩略图），删除时必须两个都删，否则库里没有这条素材、桶里却永远躺着
 * 一个没人认识的 webp。用原图路径的前缀推缩略图，和 `assetThumbUrlFromPublic` 同一套思路——
 * 目录形状改了就只改这两处。路径里没有 `/` 时返回 null（调用方只删原图）。
 */
export function assetThumbPathFromStorage(storagePath: string): string | null {
  const cut = storagePath.lastIndexOf("/");
  if (cut <= 0) return null;
  return `${storagePath.slice(0, cut)}/thumb.webp`;
}

export type AssetUrl = {
  readonly url: string;
  readonly expiresAtMs: number;
};

/**
 * 长期可存进文档的素材地址（`CAN-01a`）。
 *
 * 与 `AssetUrl` 的区别是**没有 expiresAtMs**：这是 `assets` bucket 转为 public 之后的
 * `/object/public/…` 地址，不签名、不失效。存进 `AudioCue.src` 的只能是这种——
 * 签名 URL 五分钟就过期，一旦写进文档，用户下次打开作品时音频是"静默的"，而这看起来像 bug。
 */
export type AssetPublicUrl = {
  readonly url: string;
};

export type BeginAssetUploadInput = {
  readonly projectId: ProjectId;
  readonly fileName: string;
  readonly mimeType: string;
  readonly byteSize: number;
};

export type BeginAssetUploadResult = {
  readonly assetId: AssetId;
  readonly uploadUrl: string;
  readonly expiresAtMs: number;
};

export type CommitAssetUploadMeta = {
  readonly width: number;
  readonly height: number;
  readonly durationMs?: number;
};

export interface DataApi {
  listProjects(): Promise<DataResult<ProjectSummary[]>>;
  getProject(projectId: ProjectId): Promise<DataResult<Project>>;
  createProject(input: { readonly name: string }): Promise<DataResult<Project>>;
  updateProjectSettings(
    projectId: ProjectId,
    patch: { readonly name?: string; readonly canvas?: { width: number; height: number } },
  ): Promise<DataResult<Project>>;

  deleteProject(projectId: ProjectId): Promise<DataResult<TrashedProjectSummary>>;
  listTrashedProjects(): Promise<DataResult<TrashedProjectSummary[]>>;
  restoreProject(projectId: ProjectId): Promise<DataResult<Project>>;
  purgeTrashedProjects(
    nowMs?: number,
  ): Promise<DataResult<{ readonly purged: number }>>;

  // T37 导出任务（5 个）。真正的编码在浏览器里做，这里只记「意图 + 进度日志」。
  /** 创建任务；`durationMs` 超过 `EXPORT_MAX_DURATION_MS` 直接 `VALIDATION`，不落库（EXP-03） */
  createExportJob(input: {
    projectId: ProjectId;
    docVersion: number;
    target: ExportJobTarget;
    durationMs: number;
  }): Promise<DataResult<ExportJobRecord>>;
  listExportJobs(projectId: ProjectId, limit?: number): Promise<DataResult<ExportJobRecord[]>>;
  updateExportJob(id: string, patch: ExportJobPatch): Promise<DataResult<ExportJobRecord>>;
  /** 重试：`doc_version` 不变、`attempts + 1`、进度清零（EXP-04） */
  retryExportJob(id: string): Promise<DataResult<ExportJobRecord>>;
  /** 实时订阅：进度变化推到其他标签页/设备。返回退订句柄。 */
  subscribeExportJobs(
    projectId: ProjectId,
    onChange: (job: ExportJobRecord) => void,
  ): DataResult<ExportJobSubscription>;

  // T36 分享令牌（3 个）。匿名读取**不经这张表的 RLS**：走 Edge Function `share-resolve`
  // （service role 读表 + 查撤回/过期），函数只回传 doc，不回传项目清单或素材直链。
  /** 发布：先把该项目现有的有效令牌撤掉，再插新令牌（一项目同时只有一条有效） */
  createShareToken(input: {
    projectId: ProjectId;
    docVersion: number;
    nowMs?: number;
    expiresAtMs?: number | null;
    /** 档位，省略 = `"link"`（历史行为不变） */
    kind?: ShareTier;
    /** 公开页凭证；`kind: "public"` 时必填 */
    slug?: string | null;
    /** 下载开关，省略 = true（可下载） */
    downloadAllowed?: boolean;
  }): Promise<DataResult<ShareTokenRecord>>;
  listShareTokens(projectId: ProjectId, limit?: number): Promise<DataResult<ShareTokenRecord[]>>;
  /** 撤回：只撤「当前仍有效」的那条；已撤过的返回 NOT_FOUND（撤两次不是成功两次） */
  revokeShareToken(token: string, nowMs?: number): Promise<DataResult<ShareTokenRecord>>;

  getDoc(projectId: ProjectId): Promise<DataResult<DocRecord>>;
  saveDoc(
    projectId: ProjectId,
    doc: Doc,
    expectedVersion: number,
  ): Promise<DataResult<DocRecord>>;

  listDocVersions(projectId: ProjectId, limit?: number): Promise<DataResult<DocVersionSummary[]>>;
  getDocVersion(
    projectId: ProjectId,
    version: number,
  ): Promise<DataResult<DocVersionRecord>>;
  /**
   * 回滚：把 targetVersion 的 payload 追加成新版本。
   * expectedVersion 是当前库里的 version（乐观锁），返回记录的 version = expectedVersion + 1。
   * 与 saveDoc 同一套冲突语义：被别处改过 -> CONFLICT 带 cause.current。
   */
  restoreDocVersion(
    projectId: ProjectId,
    targetVersion: number,
    expectedVersion: number,
  ): Promise<DataResult<DocRecord>>;

  listAssets(projectId: ProjectId): Promise<DataResult<AssetSummary[]>>;
  getAsset(assetId: AssetId): Promise<DataResult<Asset>>;
  getAssetUrl(assetId: AssetId): Promise<DataResult<AssetUrl>>;
  getPublicAssetUrl(assetId: AssetId): Promise<DataResult<AssetPublicUrl>>;
  beginAssetUpload(input: BeginAssetUploadInput): Promise<DataResult<BeginAssetUploadResult>>;
  commitAssetUpload(
    assetId: AssetId,
    meta: CommitAssetUploadMeta,
  ): Promise<DataResult<Asset>>;
  deleteAsset(assetId: AssetId): Promise<DataResult<void>>;
  /**
   * 上传缩略图（docs 141）：对象落在 `assetThumbPath(projectId, assetId)`，桶内 RLS 按路径首段
   * 判项目归属，所以不需要新策略、也不需要迁移。
   */
  uploadAssetThumb(input: UploadAssetThumbInput): Promise<DataResult<void>>;
}

export type UploadAssetThumbInput = {
  readonly projectId: ProjectId;
  readonly assetId: AssetId;
  readonly blob: Blob;
};

export type CreateDataApi = (deps: DataDeps) => DataApi;

export type DataDeps = {
  readonly now: () => number;
  readonly client: SupabaseClient;
};
