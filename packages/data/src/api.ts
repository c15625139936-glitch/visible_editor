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

export type AssetUrl = {
  readonly url: string;
  readonly expiresAtMs: number;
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
  beginAssetUpload(input: BeginAssetUploadInput): Promise<DataResult<BeginAssetUploadResult>>;
  commitAssetUpload(
    assetId: AssetId,
    meta: CommitAssetUploadMeta,
  ): Promise<DataResult<Asset>>;
  deleteAsset(assetId: AssetId): Promise<DataResult<void>>;
}

export type CreateDataApi = (deps: DataDeps) => DataApi;

export type DataDeps = {
  readonly now: () => number;
  readonly client: SupabaseClient;
};
