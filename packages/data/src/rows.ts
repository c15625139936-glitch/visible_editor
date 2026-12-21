/**
 * row ↔ 领域对象映射（CHG-033 D4）：**全仓唯一**做 snake ↔ camel 的地方。
 *
 * 列名以 T06 迁移为准：`assets` 是 `mime` / `size_bytes` / `file_name`（不是 §4 伪码里的
 * `mime_type` / `byte_size`），`projects` 是 `canvas` jsonb（无 `settings`、无 `created_at_ms`）。
 * 读方向一律直接取 snake 键并收窄；取错键会得到 `undefined`（不静默兜底成 0），
 * 这样列名漂移会在断言里立刻变红，而不是读出一个看似合理的错值。
 */
import type { ShareTier, ShareTokenRecord } from "./api";
import type {
  Asset,
  AssetId,
  DocRecord,
  ExportJobPatch,
  ExportJobRecord,
  ExportJobStatus,
  ExportJobTarget,
  Project,
  ProjectId,
  ProjectSummary,
  TrashedProjectSummary,
} from "./api";
import type { AssetSummary } from "./api";
import type { DocVersionRecord, DocVersionSummary } from "./api";
import { coerceDoc, type Doc } from "@repo/schema";

/** 一行数据库记录（列名 snake，值未知——映射负责收窄）。 */
export type Row = Record<string, unknown>;

// -------------------------------------------------------------------
// 读方向：Row -> 领域对象
// -------------------------------------------------------------------

export function toProject(row: Row): Project {
  return {
    id: row.id as ProjectId,
    name: row.name as string,
    canvas: row.canvas as Project["canvas"],
    updatedAtMs: row.updated_at_ms as number,
  };
}

export function toProjectSummary(row: Row): ProjectSummary {
  return {
    id: row.id as ProjectId,
    name: row.name as string,
    updatedAtMs: row.updated_at_ms as number,
  };
}

/** T42：`deleted_at_ms` 是必填字段（只对软删行调用），缺失就变 NaN 当场暴露列名漂移。 */
export function toTrashedProjectSummary(row: Row): TrashedProjectSummary {
  return {
    id: row.id as ProjectId,
    name: row.name as string,
    updatedAtMs: row.updated_at_ms as number,
    deletedAtMs: row.deleted_at_ms as number,
  };
}

export function toDocRecord(row: Row): DocRecord {
  return {
    projectId: row.project_id as ProjectId,
    // 读侧修补（X14-b）：写侧已有 saveDoc 的 safeParseDoc 拦坏文档，但库里/历史里的
    // payload 是外部输入，`as Doc` 只是断言。不走 coerceDoc 的话，坏数据直接进渲染，
    // 炸点是 undefined 报错而不是可读降级。修不动时 throw，由 getDoc 的 try/catch
    // 映射成 DATA_ERROR（编辑器落 get-doc-failed 降级 fixture，不白屏）。
    doc: coerceDoc(row.payload).doc,
    version: row.version as number,
    updatedAtMs: row.updated_at_ms as number,
  };
}

/**
 * 素材行 -> Asset。只对"已就绪"行调用（list/get 已按 ready_at_ms 过滤）。
 * duration_ms 为 null 时**省略** durationMs 键（exactOptionalPropertyTypes：不写 undefined）。
 */
export function toAsset(row: Row): Asset {
  const durationMs = row.duration_ms;
  return {
    id: row.id as AssetId,
    projectId: row.project_id as ProjectId,
    fileName: row.file_name as string,
    mimeType: row.mime as string,
    byteSize: row.size_bytes as number,
    width: row.width as number,
    height: row.height as number,
    ...(typeof durationMs === "number" ? { durationMs } : {}),
    createdAtMs: row.created_at_ms as number,
  };
}

export function toAssetSummary(row: Row): AssetSummary {
  return toAsset(row);
}

/** 读取行的存储路径（getAssetUrl / deleteAsset 定位对象用）。 */
export function readStoragePath(row: Row): string {
  return row.storage_path as string;
}

// -------------------------------------------------------------------
// 写方向：领域输入 -> Row 片段（列名 snake）
// -------------------------------------------------------------------

export type ProjectInsertRow = {
  readonly id: ProjectId;
  readonly name: string;
  readonly canvas: Project["canvas"];
  readonly updated_at_ms: number;
};

export function projectInsertRow(
  id: ProjectId,
  name: string,
  canvas: Project["canvas"],
  updatedAtMs: number,
): ProjectInsertRow {
  return { id, name, canvas, updated_at_ms: updatedAtMs };
}

/** updateProjectSettings 的部分更新片段；只带传入的字段。 */
export function projectUpdateRow(
  patch: { readonly name?: string; readonly canvas?: Project["canvas"] },
  updatedAtMs: number,
): Row {
  const row: Row = { updated_at_ms: updatedAtMs };
  if (patch.name !== undefined) row.name = patch.name;
  if (patch.canvas !== undefined) row.canvas = patch.canvas;
  return row;
}

/**
 * beginAssetUpload 的 pending 行：宽高未知 -> null（0002 已放宽为可空），ready_at_ms 为 null。
 * owner 不入库（归属走 is_project_owner(project_id)，CHG-032 D4）。
 */
export type AssetPendingRow = {
  readonly id: AssetId;
  readonly project_id: ProjectId;
  readonly file_name: string;
  readonly mime: string;
  readonly size_bytes: number;
  readonly width: null;
  readonly height: null;
  readonly duration_ms: null;
  readonly storage_path: string;
  readonly created_at_ms: number;
  readonly ready_at_ms: null;
};

export function assetPendingRow(input: {
  readonly id: AssetId;
  readonly projectId: ProjectId;
  readonly fileName: string;
  readonly mimeType: string;
  readonly byteSize: number;
  readonly storagePath: string;
  readonly createdAtMs: number;
}): AssetPendingRow {
  return {
    id: input.id,
    project_id: input.projectId,
    file_name: input.fileName,
    mime: input.mimeType,
    size_bytes: input.byteSize,
    width: null,
    height: null,
    duration_ms: null,
    storage_path: input.storagePath,
    created_at_ms: input.createdAtMs,
    ready_at_ms: null,
  };
}

/** commitAssetUpload 填实测宽高与就绪时间。 */
export function assetCommitRow(
  meta: { readonly width: number; readonly height: number; readonly durationMs?: number },
  readyAtMs: number,
): Row {
  const row: Row = {
    width: meta.width,
    height: meta.height,
    duration_ms: meta.durationMs ?? null,
    ready_at_ms: readyAtMs,
  };
  return row;
}

export function docInsertRow(
  projectId: ProjectId,
  doc: Doc,
  updatedAtMs: number,
): Row {
  return { project_id: projectId, version: 1, payload: doc, updated_at_ms: updatedAtMs };
}

export function docUpdateRow(
  doc: Doc,
  nextVersion: number,
  updatedAtMs: number,
): Row {
  return { payload: doc, version: nextVersion, updated_at_ms: updatedAtMs };
}

// -------------------------------------------------------------------
// 版本历史（T41）
// -------------------------------------------------------------------

/** 快照元数据。只取 version / created_at_ms，payload 不读（清单页不需要）。 */
export function toDocVersionSummary(row: Row): DocVersionSummary {
  return {
    version: row.version as number,
    createdAtMs: row.created_at_ms as number,
  };
}

/**
 * 单条快照。payload 与 toDocRecord 走同一条修补路径（X14-b）：历史里的 payload 也是外部输入，
 * 且比"当前文档"更可能是旧格式——回滚恰恰会把旧格式重新推回前台。
 */
/** T37：新建任务的行。状态一律从 `queued` 起步——`running` 由第一次进度回填写入。 */
export function exportJobInsertRow(input: {
  readonly id: string;
  readonly projectId: ProjectId;
  readonly docVersion: number;
  readonly target: ExportJobTarget;
  readonly nowMs: number;
}): Row {
  return {
    id: input.id,
    project_id: input.projectId,
    doc_version: input.docVersion,
    target: input.target,
    status: "queued",
    frames_total: 0,
    frames_encoded: 0,
    frames_dropped: 0,
    error_reason: null,
    storage_path: null,
    size_bytes: null,
    attempts: 1,
    created_at_ms: input.nowMs,
    updated_at_ms: input.nowMs,
  };
}

/** 进度回填的行：只写 patch 里给过的列，没给的不动（避免把 null 覆盖已有值）。 */
export function exportJobPatchRow(patch: ExportJobPatch, nowMs: number): Row {
  const row: Row = { updated_at_ms: nowMs };
  if (patch.status !== undefined) row["status"] = patch.status;
  if (patch.framesTotal !== undefined) row["frames_total"] = patch.framesTotal;
  if (patch.framesEncoded !== undefined) row["frames_encoded"] = patch.framesEncoded;
  if (patch.framesDropped !== undefined) row["frames_dropped"] = patch.framesDropped;
  if (patch.errorReason !== undefined) row["error_reason"] = patch.errorReason;
  if (patch.storagePath !== undefined) row["storage_path"] = patch.storagePath;
  if (patch.sizeBytes !== undefined) row["size_bytes"] = patch.sizeBytes;
  return row;
}

export function toExportJobRecord(row: Row): ExportJobRecord {
  return {
    id: row["id"] as string,
    projectId: row["project_id"] as ProjectId,
    docVersion: row["doc_version"] as number,
    target: row["target"] as ExportJobTarget,
    status: row["status"] as ExportJobStatus,
    framesTotal: row["frames_total"] as number,
    framesEncoded: row["frames_encoded"] as number,
    framesDropped: row["frames_dropped"] as number,
    errorReason: (row["error_reason"] ?? null) as string | null,
    storagePath: (row["storage_path"] ?? null) as string | null,
    sizeBytes: (row["size_bytes"] ?? null) as number | null,
    attempts: row["attempts"] as number,
    createdAtMs: row["created_at_ms"] as number,
    updatedAtMs: row["updated_at_ms"] as number,
  };
}

export function shareTokenInsertRow(input: {
  readonly token: string;
  readonly projectId: ProjectId;
  readonly docVersion: number;
  readonly nowMs: number;
  readonly expiresAtMs: number | null;
  readonly kind: ShareTier;
  readonly slug: string | null;
  readonly downloadAllowed: boolean;
}): Row {
  return {
    token: input.token,
    project_id: input.projectId,
    doc_version: input.docVersion,
    created_at_ms: input.nowMs,
    revoked_at_ms: null,
    expires_at_ms: input.expiresAtMs,
    kind: input.kind,
    slug: input.slug,
    download_allowed: input.downloadAllowed,
  };
}

export function toShareTokenRecord(row: Row): ShareTokenRecord {
  return {
    token: row["token"] as string,
    projectId: row["project_id"] as ProjectId,
    docVersion: row["doc_version"] as number,
    createdAtMs: row["created_at_ms"] as number,
    revokedAtMs: (row["revoked_at_ms"] ?? null) as number | null,
    expiresAtMs: (row["expires_at_ms"] ?? null) as number | null,
    // 兜底：0009 之前的行没有这三列（或假 client 没给），语义上等价于"链接档、可下载"
    kind: ((row["kind"] ?? "link") as ShareTier),
    slug: (row["slug"] ?? null) as string | null,
    downloadAllowed: (row["download_allowed"] ?? true) as boolean,
  };
}

export function toDocVersionRecord(row: Row): DocVersionRecord {
  return {
    projectId: row.project_id as ProjectId,
    version: row.version as number,
    doc: coerceDoc(row.payload).doc,
    createdAtMs: row.created_at_ms as number,
  };
}
