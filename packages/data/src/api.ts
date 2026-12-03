/**
 * data 层的对外形状（T04 / CHG-029）：**只冻结签名，不写实现**。
 *
 * 12 个方法按资源分组：项目 4 / 文档 2 / 素材 6（D4），读写分开，不设万能 save。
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

export type DocRecord = {
  readonly projectId: ProjectId;
  readonly doc: Doc;
  readonly version: number;
  readonly updatedAtMs: number;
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

  getDoc(projectId: ProjectId): Promise<DataResult<DocRecord>>;
  saveDoc(
    projectId: ProjectId,
    doc: Doc,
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
