/**
 * `@repo/data` 查询层实现（CHG-033 / T23）：把 T04 冻结的签名接上 Supabase（T37 起 24 个）。
 *
 * 三条硬约束（派发书核心）：
 * ① `saveDoc` 用 `update … eq(version, expected)` 一条语句同时"判定 + 推进"，禁 upsert、禁先读后写；
 * ② `beginAssetUpload` 先插行、后换签名 URL，顺序反了会产生永久孤儿文件；
 * ③ 错误码在 `result.ts` 一处映射（23514→VALIDATION、23505→CONFLICT），此文件不重复写码字面量。
 *
 * 所有写入时间取自 `deps.now()`（D5），src 内不使用墙钟 API（Date 的当前时间）。
 * 每个方法都包 try/catch：断网/抛错一律翻译成 `ok:false`，绝不 reject（CHG-029 D1）。
 */
import { describeIssues, safeParseDoc } from "@repo/schema";
import type {
  Asset,
  AssetId,
  AssetPublicUrl,
  AssetSummary,
  AssetUrl,
  BeginAssetUploadResult,
  CreateDataApi,
  DataApi,
  DocRecord,
  DocVersionRecord,
  DocVersionSummary,
  Project,
  ProjectId,
  ExportJobPatch,
  ExportJobRecord,
  ExportJobSubscription,
  ExportJobTarget,
  ProjectSummary,
  ShareTokenRecord,
  TrashedProjectSummary,
} from "./api";
import { EXPORT_MAX_DURATION_MS, TRASH_RETENTION_MS, assetThumbPath, assetThumbPathFromStorage, validateShareDraft } from "./api";
import type { DataResult } from "./errors";
import { exportJobInsertRow, exportJobPatchRow, toExportJobRecord } from "./rows";
import { shareTokenInsertRow, toShareTokenRecord } from "./rows";
import { fail, ok, toDataError, toResult } from "./result";
import {
  assetCommitRow,
  assetPendingRow,
  docInsertRow,
  docUpdateRow,
  projectInsertRow,
  projectUpdateRow,
  readStoragePath,
  toAsset,
  toAssetSummary,
  toDocRecord,
  toDocVersionRecord,
  toDocVersionSummary,
  toProject,
  toProjectSummary,
  toTrashedProjectSummary,
  type Row,
} from "./rows";

const BUCKET = "assets";
/** 签名 URL 有效期：5 分钟。传给 Supabase 是秒，写进 expiresAtMs 是毫秒。 */
const SIGNED_URL_TTL_MS = 300_000;
/** 新建项目的默认画布；契约 createProject 只给 name，尺寸取此默认（见交接的偏离说明）。 */
const DEFAULT_CANVAS: Project["canvas"] = { width: 1920, height: 1080 };

/** 版本历史：界面一次最多看 50 条，服务端不让客户端要出全库。 */
const VERSION_LIMIT_DEFAULT = 50;
const VERSION_LIMIT_MAX = 200;

/** limit 是外部输入（URL / 界面控件），必须夹紧：NaN / 负数 / 超大值一律收敛。 */
function clampVersionLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return VERSION_LIMIT_DEFAULT;
  const int = Math.floor(limit);
  if (int < 1) return 1;
  return Math.min(int, VERSION_LIMIT_MAX);
}

function rowsOf(data: unknown): Row[] {
  return Array.isArray(data) ? (data as Row[]) : [];
}

export const createDataApi: CreateDataApi = (deps) => {
  const { client, now } = deps;

  async function getDocInternal(projectId: ProjectId): Promise<DataResult<DocRecord>> {
    const { data, error } = await client.from("docs").select("*").eq("project_id", projectId).single();
    if (error) return toResult<DocRecord>(error);
    return ok(toDocRecord(data as Row));
  }

  // 冲突时读现状塞进 cause.current（errors.ts 约定 current 是 DocRecord，不是 DataResult）。
  // CHG-035 D6：重读也拿不到时（行被 RLS 过滤 = 不是我的，或根本不存在），必须回 NOT_FOUND
  // 且不带 cause——CONFLICT+current 会把 A 的整份文档泄漏给 B，也让 B 能枚举存在性。
  // "看得见但版本不对" 才是真正的乐观锁 CONFLICT。
  async function conflictOn(projectId: ProjectId): Promise<DataResult<DocRecord>> {
    const res = await getDocInternal(projectId);
    if (!res.ok) {
      // 重读也失败：不回带 cause（避免任何 cause.current 残留）；也不把 NOT_FOUND 篡改成 CONFLICT。
      return fail<DocRecord>({ code: res.error.code, message: res.error.message });
    }
    return fail<DocRecord>({
      code: "CONFLICT",
      message: "文档已被其他会话修改",
      cause: { current: res.data },
    });
  }

  const api: DataApi = {
    async listProjects() {
      try {
        const { data, error } = await client
          .from("projects")
          .select("id,name,updated_at_ms")
          .is("deleted_at_ms", null)
          .order("updated_at_ms", { ascending: false });
        if (error) return toResult<ProjectSummary[]>(error);
        return ok(rowsOf(data).map(toProjectSummary));
      } catch (err) {
        return toResult<ProjectSummary[]>(err);
      }
    },

    async getProject(projectId) {
      try {
        const { data, error } = await client.from("projects").select("*").eq("id", projectId).single();
        if (error) return toResult<Project>(error);
        return ok(toProject(data as Row));
      } catch (err) {
        return toResult<Project>(err);
      }
    },

    async createProject(input) {
      try {
        const id = crypto.randomUUID();
        // owner_id 不在插入行里：由 0002 的 DB 默认值 auth.uid() 提供（D11），
        // 与 projects_insert_own 的 with check 自洽；service_role/anon 下会撞 NOT NULL 明确失败。
        const { data, error } = await client
          .from("projects")
          .insert(projectInsertRow(id, input.name, DEFAULT_CANVAS, now()))
          .select("*")
          .single();
        if (error) return toResult<Project>(error);
        return ok(toProject(data as Row));
      } catch (err) {
        return toResult<Project>(err);
      }
    },

    async updateProjectSettings(projectId, patch) {
      try {
        const { data, error } = await client
          .from("projects")
          .update(projectUpdateRow(patch, now()))
          .eq("id", projectId)
          .select("*")
          .single();
        if (error) return toResult<Project>(error);
        return ok(toProject(data as Row));
      } catch (err) {
        return toResult<Project>(err);
      }
    },

    async deleteProject(projectId) {
      try {
        // 幂等：`is(null)` 让重复软删不改 deleted_at_ms —— 否则用户误点一次就给回收站续命 7 天。
        const { data, error } = await client
          .from("projects")
          .update({ deleted_at_ms: now() })
          .eq("id", projectId)
          .is("deleted_at_ms", null)
          .select("id,name,updated_at_ms,deleted_at_ms")
          .single();
        if (error) {
          const existing = await client
            .from("projects")
            .select("id,name,updated_at_ms,deleted_at_ms")
            .eq("id", projectId)
            .not("deleted_at_ms", "is", null)
            .single();
          // 已在回收站里 -> 原样回给调用方（幂等）；真的不存在才报原来的错（PGRST116 -> NOT_FOUND）。
          if (existing.error) return toResult<TrashedProjectSummary>(error);
          return ok(toTrashedProjectSummary(existing.data as Row));
        }
        return ok(toTrashedProjectSummary(data as Row));
      } catch (err) {
        return toResult<TrashedProjectSummary>(err);
      }
    },

    async listTrashedProjects() {
      try {
        const { data, error } = await client
          .from("projects")
          .select("id,name,updated_at_ms,deleted_at_ms")
          .not("deleted_at_ms", "is", null)
          .order("deleted_at_ms", { ascending: false });
        if (error) return toResult<TrashedProjectSummary[]>(error);
        return ok(rowsOf(data).map(toTrashedProjectSummary));
      } catch (err) {
        return toResult<TrashedProjectSummary[]>(err);
      }
    },

    async restoreProject(projectId) {
      try {
        // 恢复要刷新 updated_at_ms（PRJ-05 判据）；`not(... is null)` 让"不在回收站里"变成
        // NOT_FOUND 而不是静默成功 —— 否则"恢复了一个从没删过的项目"看起来像成功。
        const { data, error } = await client
          .from("projects")
          .update({ deleted_at_ms: null, updated_at_ms: now() })
          .eq("id", projectId)
          .not("deleted_at_ms", "is", null)
          .select("*")
          .single();
        if (error) return toResult<Project>(error);
        return ok(toProject(data as Row));
      } catch (err) {
        return toResult<Project>(err);
      }
    },

    async purgeTrashedProjects(nowMs) {
      try {
        const cutoffMs = (nowMs ?? now()) - TRASH_RETENTION_MS;
        // 手工触发（PRJ-06 原话）而不是 pg_cron：本地栈无调度器，且定时壳将来只是一个调用方。
        // 到期判据 `<=`：正好满 7 天即到期，边界由单测钉死。
        const { data, error } = await client
          .from("projects")
          .select("id")
          .not("deleted_at_ms", "is", null)
          .lte("deleted_at_ms", cutoffMs)
          .order("deleted_at_ms", { ascending: true });
        if (error) return toResult<{ readonly purged: number }>(error);
        let purged = 0;
        for (const row of rowsOf(data)) {
          const id = row.id as ProjectId;
          // 删行即级联删 docs / assets 行（FK on delete cascade）。storage 对象不由 SQL 删，
          // 属 T38 的清理函数职责，本条记在遗留。
          const { error: deleteError } = await client
            .from("projects")
            .delete()
            .eq("id", id)
            .not("deleted_at_ms", "is", null);
          if (deleteError) return toResult<{ readonly purged: number }>(deleteError);
          purged += 1;
        }
        return ok({ purged });
      } catch (err) {
        return toResult<{ readonly purged: number }>(err);
      }
    },

    async getDoc(projectId) {
      try {
        return await getDocInternal(projectId);
      } catch (err) {
        return toResult<DocRecord>(err);
      }
    },

    async saveDoc(projectId, doc, expectedVersion) {
      try {
        // D8：写前校验，坏文档不进库。
        const parsed = safeParseDoc(doc);
        if (!parsed.success) {
          return fail<DocRecord>({
            code: "VALIDATION",
            message: describeIssues(parsed.error),
            cause: parsed.error,
          });
        }
        const validated = parsed.data;

        if (expectedVersion === 0) {
          const { data, error } = await client
            .from("docs")
            .insert(docInsertRow(projectId, validated, now()))
            .select("*")
            .single();
          if (error) {
            const mapped = toDataError(error);
            // 并发 insert 撞主键 -> CONFLICT 带 current（不是裸错误）。
            return mapped.code === "CONFLICT" ? await conflictOn(projectId) : fail<DocRecord>(mapped);
          }
          return ok(toDocRecord(data as Row));
        }

        // 一条 update 同时判定 version 是否仍为 expected、并推进到 expected+1。
        const { data, error } = await client
          .from("docs")
          .update(docUpdateRow(validated, expectedVersion + 1, now()))
          .eq("project_id", projectId)
          .eq("version", expectedVersion)
          .select("*");
        if (error) return toResult<DocRecord>(error);
        const updated = rowsOf(data);
        if (updated.length === 0) return await conflictOn(projectId); // 0 行即冲突
        return ok(toDocRecord(updated[0] as Row));
      } catch (err) {
        return toResult<DocRecord>(err);
      }
    },

    // T41：版本历史三条。两条读 + 一条回滚（回滚的写仍走 saveDoc 的同一条 CAS）。
    async listDocVersions(projectId, limit) {
      try {
        const { data, error } = await client
          .from("doc_versions")
          .select("version,created_at_ms")
          .eq("project_id", projectId)
          .order("version", { ascending: false })
          .limit(clampVersionLimit(limit));
        if (error) return toResult<DocVersionSummary[]>(error);
        return ok(rowsOf(data).map(toDocVersionSummary));
      } catch (err) {
        return toResult<DocVersionSummary[]>(err);
      }
    },

    async getDocVersion(projectId, version) {
      try {
        const { data, error } = await client
          .from("doc_versions")
          .select("*")
          .eq("project_id", projectId)
          .eq("version", version)
          .single();
        // .single() 0 行 -> PGRST116 -> NOT_FOUND。cause 会带上这条 PostgREST 消息（不含行数据），
        // 不泄漏他人文档；真正必须避免的是 CONFLICT 那种带 payload 的 cause.current。
        if (error) return toResult<DocVersionRecord>(error);
        return ok(toDocVersionRecord(data as Row));
      } catch (err) {
        return toResult<DocVersionRecord>(err);
      }
    },

    // 回滚 = 「把旧 payload 追加成新版本」，不是把 version 改回去（改回去会让 Autosave
    // 的 baseVersion 错位，回滚后一编辑就撞 CONFLICT）：
    // ① 先读快照 —— 目标版本不存在就到此为止，零写入；
    // ② 再走 saveDoc 的同一条 CAS（update … eq(version, expectedVersion)、version +1）。
    // 所以写前校验、冲突语义、快照触发器全部复用，不存在第二条写路径。
    async restoreDocVersion(projectId, targetVersion, expectedVersion) {
      try {
        const snapshot = await api.getDocVersion(projectId, targetVersion);
        if (!snapshot.ok) return fail<DocRecord>(snapshot.error);
        return await api.saveDoc(projectId, snapshot.data.doc, expectedVersion);
      } catch (err) {
        return toResult<DocRecord>(err);
      }
    },

    async listAssets(projectId) {
      try {
        const { data, error } = await client
          .from("assets")
          .select("*")
          .eq("project_id", projectId)
          .not("ready_at_ms", "is", null)
          .order("created_at_ms", { ascending: false });
        if (error) return toResult<AssetSummary[]>(error);
        return ok(rowsOf(data).map(toAssetSummary));
      } catch (err) {
        return toResult<AssetSummary[]>(err);
      }
    },

    async getAsset(assetId) {
      try {
        const { data, error } = await client
          .from("assets")
          .select("*")
          .eq("id", assetId)
          .not("ready_at_ms", "is", null)
          .single();
        if (error) return toResult<Asset>(error);
        return ok(toAsset(data as Row));
      } catch (err) {
        return toResult<Asset>(err);
      }
    },

    async getAssetUrl(assetId) {
      try {
        const { data, error } = await client
          .from("assets")
          .select("storage_path")
          .eq("id", assetId)
          .not("ready_at_ms", "is", null)
          .single();
        if (error) return toResult<AssetUrl>(error);
        const path = readStoragePath(data as Row);
        const signed = await client.storage.from(BUCKET).createSignedUrl(path, SIGNED_URL_TTL_MS / 1000);
        if (signed.error || !signed.data) return toResult<AssetUrl>(signed.error ?? new Error("empty signed url"));
        return ok({ url: signed.data.signedUrl, expiresAtMs: now() + SIGNED_URL_TTL_MS });
      } catch (err) {
        return toResult<AssetUrl>(err);
      }
    },

    /**
     * CAN-01a：给文档用的长期地址。bucket 若不是 public，`getPublicUrl` 依然会返回一个字符串
     * ——它不发请求、不校验——所以要**在文档里说清楚**这一步依赖 `0008_assets_public.sql`；
     * 漏了那条迁移，拿到的 URL 打开是 403，而这里不会报错。这是本方法唯一的坑。
     */
    async getPublicAssetUrl(assetId) {
      try {
        const { data, error } = await client
          .from("assets")
          .select("storage_path")
          .eq("id", assetId)
          .not("ready_at_ms", "is", null)
          .single();
        if (error) return toResult<AssetPublicUrl>(error);
        const path = readStoragePath(data as Row);
        const pub = client.storage.from(BUCKET).getPublicUrl(path);
        const url = pub.data.publicUrl;
        if (url === "" || url === undefined) return toResult<AssetPublicUrl>(new Error("empty public url"));
        return ok({ url });
      } catch (err) {
        return toResult<AssetPublicUrl>(err);
      }
    },

    async beginAssetUpload(input) {
      try {
        const assetId = crypto.randomUUID();
        const path = `${input.projectId}/${assetId}/${input.fileName}`;
        // 步骤 1：先插 pending 行（ready_at_ms = null）。
        const inserted = await client
          .from("assets")
          .insert(
            assetPendingRow({
              id: assetId,
              projectId: input.projectId,
              fileName: input.fileName,
              mimeType: input.mimeType,
              byteSize: input.byteSize,
              storagePath: path,
              createdAtMs: now(),
            }),
          )
          .select("*")
          .single();
        if (inserted.error) return toResult<BeginAssetUploadResult>(inserted.error);
        // 步骤 2：行已落库，再换签名上传 URL；此步失败可重试（行不算孤儿，因为已有记录）。
        const signed = await client.storage.from(BUCKET).createSignedUploadUrl(path);
        if (signed.error || !signed.data) {
          return toResult<BeginAssetUploadResult>(signed.error ?? new Error("empty upload url"));
        }
        return ok({ assetId, uploadUrl: signed.data.signedUrl, expiresAtMs: now() + SIGNED_URL_TTL_MS });
      } catch (err) {
        return toResult<BeginAssetUploadResult>(err);
      }
    },

    async commitAssetUpload(assetId, meta) {
      try {
        // 只填仍处于 pending（ready_at_ms is null）的行，避免重复 commit 覆盖已就绪素材。
        const { data, error } = await client
          .from("assets")
          .update(assetCommitRow(meta, now()))
          .eq("id", assetId)
          .is("ready_at_ms", null)
          .select("*")
          .single();
        if (error) return toResult<Asset>(error);
        return ok(toAsset(data as Row));
      } catch (err) {
        return toResult<Asset>(err);
      }
    },

    async deleteAsset(assetId) {
      try {
        const { data, error } = await client.from("assets").select("storage_path").eq("id", assetId).single();
        if (error) return toResult<void>(error);
        const path = readStoragePath(data as Row);
        // D9：先删对象再删行——反了会在删行成功后删对象失败时留下永久孤儿文件。
        // 一条素材在桶里是**两个对象**（原图 + 同目录 `thumb.webp`，见 uploadAssetThumb），
        // 只删原图等于"删了一半"：库里查不到这条素材，桶里却永远躺着一个没人认识的 webp，
        // 对象计数与素材数从此各说各话（实测就是 assets 8 / objects 9 这种情况）。
        const thumb = assetThumbPathFromStorage(path);
        const paths = thumb === null ? [path] : [path, thumb];
        const both = await client.storage.from(BUCKET).remove(paths);
        // 退一步：缩略图删不掉（比如它本来就没生成出来）不该让"删素材"整个失败——
        // 卡住的代价是用户永远删不掉这条素材，而残留一个 thumb 的代价只是桶里多一个孤儿。
        // 所以只在"带缩略图那一次"失败时才退成只删原图，原图删不掉仍然算失败。
        const removed = both.error ? await client.storage.from(BUCKET).remove([path]) : both;
        if (removed.error) return toResult<void>(removed.error);
        const { error: delError } = await client.from("assets").delete().eq("id", assetId);
        if (delError) return toResult<void>(delError);
        return ok(undefined);
      } catch (err) {
        return toResult<void>(err);
      }
    },
    async uploadAssetThumb(input) {
      try {
        // 路径由 (projectId, assetId) 推导，桶内 RLS 只看路径首段是否属于当前用户的项目，
        // 所以这条走的还是既有 insert 策略；`upsert` 让"重传同一张缩略图"是覆盖而不是 409。
        const { error } = await client.storage
          .from(BUCKET)
          .upload(assetThumbPath(input.projectId, input.assetId), input.blob, {
            contentType: "image/webp",
            upsert: true,
          });
        if (error) return toResult<void>(error);
        return ok(undefined);
      } catch (err) {
        return toResult<void>(err);
      }
    },

    async createShareToken(input) {
      try {
        const kind = input.kind ?? "link";
        const slug = input.slug ?? null;
        const downloadAllowed = input.downloadAllowed ?? true;
        // 两层校验里的"人能看懂"那一层：库里还有 share_tokens_tier_shape 兜底，
        // 但它的报错是 23514 一大段英文，界面上要显示的是能照做的一句话
        const invalid = validateShareDraft({
          kind,
          slug,
          expiresAtMs: input.expiresAtMs ?? null,
        });
        if (invalid !== null) {
          return fail<ShareTokenRecord>({ code: "VALIDATION", message: invalid });
        }
        const timestamp = input.nowMs ?? now();
        // 先把现有有效令牌全部撤掉：一项目同时只有一条有效（迁移的 partial unique 兜底）。
        // 这也是 EXP-07「撤回后原链接立即失效」的实现——旧令牌变失效行，新令牌是新行。
        const revoked = await client
          .from("share_tokens")
          .update({ revoked_at_ms: timestamp })
          .eq("project_id", input.projectId)
          .is("revoked_at_ms", null);
        if (revoked.error) return toResult<ShareTokenRecord>(revoked.error);

        // 两段 randomUUID 拼出 72 字符，落在迁移的 32..128 区间内；单段只有 36 字符（含 4 个连字符），
        // 长度下界是 SHARE_TOKEN_MIN_LENGTH 的第一道保险，不能只靠一段。
        const token = `${globalThis.crypto.randomUUID()}${globalThis.crypto.randomUUID()}`;
        const inserted = await client
          .from("share_tokens")
          .insert(
            shareTokenInsertRow({
              token,
              projectId: input.projectId,
              docVersion: input.docVersion,
              nowMs: timestamp,
              expiresAtMs: input.expiresAtMs ?? null,
              kind,
              slug,
              downloadAllowed,
            }),
          )
          .select("*")
          .single();
        if (inserted.error) return toResult<ShareTokenRecord>(inserted.error);
        return ok(toShareTokenRecord(inserted.data as Row));
      } catch (err) {
        return toResult<ShareTokenRecord>(err);
      }
    },

    async listShareTokens(projectId, limit) {
      try {
        const { data, error } = await client
          .from("share_tokens")
          .select("*")
          .eq("project_id", projectId)
          .order("created_at_ms", { ascending: false })
          .limit(limit ?? 10);
        if (error) return toResult<ShareTokenRecord[]>(error);
        return ok((data as Row[]).map(toShareTokenRecord));
      } catch (err) {
        return toResult<ShareTokenRecord[]>(err);
      }
    },

    async revokeShareToken(token, nowMs) {
      try {
        const timestamp = nowMs ?? now();
        // `.is(revoked_at_ms, null)` 让撤回幂等：第二次撤同一令牌命中 0 行 -> NOT_FOUND，
        // 而不是把撤回时间往后推（否则反复点会刷新「有效期」）。
        const { data, error } = await client
          .from("share_tokens")
          .update({ revoked_at_ms: timestamp })
          .eq("token", token)
          .is("revoked_at_ms", null)
          .select("*")
          .single();
        if (error) return toResult<ShareTokenRecord>(error);
        return ok(toShareTokenRecord(data as Row));
      } catch (err) {
        return toResult<ShareTokenRecord>(err);
      }
    },

    async createExportJob(input) {
      try {
        // EXP-03：超长作品必须在**写库之前**拦下。"不创建任务"与"创建后失败"是两件事：
        // 前者用户在列表里看不到任何行，后者会留一条红记录。
        if (input.durationMs > EXPORT_MAX_DURATION_MS) {
          return fail<ExportJobRecord>({
            code: "VALIDATION",
            message: `作品时长 ${Math.round(input.durationMs / 1000)}s 超过导出上限 5 分钟，未创建任务`,
          });
        }
        const id = crypto.randomUUID();
        const timestamp = now();
        const inserted = await client
          .from("export_jobs")
          .insert(
            exportJobInsertRow({
              id,
              projectId: input.projectId,
              docVersion: input.docVersion,
              target: input.target,
              nowMs: timestamp,
            }),
          )
          .select("*")
          .single();
        if (inserted.error) return toResult<ExportJobRecord>(inserted.error);
        return ok(toExportJobRecord(inserted.data as Row));
      } catch (err) {
        return toResult<ExportJobRecord>(err);
      }
    },

    async listExportJobs(projectId, limit) {
      try {
        const { data, error } = await client
          .from("export_jobs")
          .select("*")
          .eq("project_id", projectId)
          .order("created_at_ms", { ascending: false })
          .limit(limit ?? 20);
        if (error) return toResult<ExportJobRecord[]>(error);
        return ok((data as Row[]).map(toExportJobRecord));
      } catch (err) {
        return toResult<ExportJobRecord[]>(err);
      }
    },

    async updateExportJob(id, patch) {
      try {
        const { data, error } = await client
          .from("export_jobs")
          .update(exportJobPatchRow(patch, now()))
          .eq("id", id)
          .select("*")
          .single();
        if (error) return toResult<ExportJobRecord>(error);
        return ok(toExportJobRecord(data as Row));
      } catch (err) {
        return toResult<ExportJobRecord>(err);
      }
    },

    async retryExportJob(id) {
      try {
        // EXP-04：重试不换版本——doc_version 是首次创建时钉住的快照锚点，
        // 换了版本就等于"同一份结果的另一次导出"，那两条产出无法对账。
        const existing = await client.from("export_jobs").select("*").eq("id", id).single();
        if (existing.error) return toResult<ExportJobRecord>(existing.error);
        const row = toExportJobRecord(existing.data as Row);
        if (row.status === "queued" || row.status === "running") {
          return fail<ExportJobRecord>({
            code: "VALIDATION",
            message: "该任务仍在进行中，不能重试",
          });
        }
        const retried = await client
          .from("export_jobs")
          .update({
            status: "queued",
            frames_encoded: 0,
            frames_dropped: 0,
            error_reason: null,
            storage_path: null,
            size_bytes: null,
            attempts: row.attempts + 1,
            updated_at_ms: now(),
          })
          .eq("id", id)
          .select("*")
          .single();
        if (retried.error) return toResult<ExportJobRecord>(retried.error);
        return ok(toExportJobRecord(retried.data as Row));
      } catch (err) {
        return toResult<ExportJobRecord>(err);
      }
    },

    subscribeExportJobs(projectId, onChange) {
      try {
        const channel = client
          .channel(`export_jobs:${projectId}`)
          .on(
            "postgres_changes",
            {
              event: "*",
              schema: "public",
              table: "export_jobs",
              filter: `project_id=eq.${projectId}`,
            },
            (payload) => {
              const next = (payload as { new?: Row }).new;
              if (next === undefined) return;
              // 删行事件没有 new：进度面板只关心"变了"，不需要处理删除。
              onChange(toExportJobRecord(next));
            },
          )
          .subscribe();
        return ok({
          unsubscribe: (): void => {
            void client.removeChannel(channel);
          },
        });
      } catch (err) {
        return toResult<ExportJobSubscription>(err);
      }
    },
  };

  return api;
};
