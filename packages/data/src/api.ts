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
 */
export type ShareTokenRecord = {
  readonly token: string;
  readonly projectId: ProjectId;
  readonly docVersion: number;
  readonly createdAtMs: number;
  readonly revokedAtMs: number | null;
  readonly expiresAtMs: number | null;
};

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
