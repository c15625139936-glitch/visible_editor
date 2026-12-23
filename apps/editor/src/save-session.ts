/**
 * T33-c 2a 保存会话的注入形状。
 *
 * 只描述「怎么存」：api 的两个方法、project 标识、可选存储实现。
 * 具体引擎在 `@repo/data` 的 `createAutosave`（防抖 / maxWait 上限 / 冲突停手 / 草稿落盘），
 * 这里不重复实现任何一条底线，否则两份口径必然漂移。
 */
import type {
  AssetPublicUrl,
  AssetSummary,
  DataApi,
  DataResult,
  DocRecord,
  DocVersionSummary,
  Project,
  ShareTier,
  ShareTokenRecord,
  StorageLike,
  TrashedProjectSummary,
} from "@repo/data";
import type { PlayStats } from "./play-stats.ts";

/**
 * T41-b 版本历史注入形状：只给「列清单」与「回滚」两个动作，不把整张快照表扔给界面。
 *
 * `restore` 的 `expectedVersion` 必须由调用方（provider）用**会话基线**填，
 * 界面不参与：回滚一旦自己猜版本号，就成了绕过乐观锁的后门。
 */
export interface VersionHistoryOps {
  readonly list: (projectId: string, limit?: number) => Promise<DataResult<DocVersionSummary[]>>;
  readonly restore: (
    projectId: string,
    targetVersion: number,
    expectedVersion: number,
  ) => Promise<DataResult<DocRecord>>;
}

/**
 * T36-c/T36-e 分享令牌注入形状：建一条、查什么是生效的、撤回那一条。
 *
 * T36-c 刻意只导出 `create`，因为当时「哪一条令牌归谁」的界面归属没定。T36-e 定了：
 * 一个项目同时只有一条生效令牌（`share_tokens_one_live_idx` 的部分唯一索引），
 * 所以界面不需要"列表管理"，只需要"当前那一条"——`list` 拿到最近几条后由 provider
 * 按 `isShareTokenLive` 挑出唯一的那条，`revoke` 拿到的就是这条的 token。
 */
/**
 * 一条要发布的分享（`T61`）。两档的形状差异全部在这里显式写出来，不靠调用点自觉：
 * 链接档有 TTL、无 slug；公开页无 TTL、必有 slug。
 */
export interface ShareDraft {
  readonly docVersion: number;
  readonly expiresAtMs: number | null;
  readonly kind: ShareTier;
  readonly slug: string | null;
  readonly downloadAllowed: boolean;
}

export interface ShareOps {
  /**
   * T36-g / T61：`expiresAtMs` 与 `slug` 由调用方按档位给（链接 = 现在 + 7 天；公开页 = null + slug）。
   * 数据层的默认仍然是 null，界面对老链接照样显示「不限期」。
   */
  readonly create: (projectId: string, draft: ShareDraft) => Promise<DataResult<ShareTokenRecord>>;
  readonly list: (projectId: string, limit?: number) => Promise<DataResult<ShareTokenRecord[]>>;
  readonly revoke: (token: string) => Promise<DataResult<ShareTokenRecord>>;
  /**
   * `P-08` 访问统计（可选）。缺省时顶栏不出现「访问统计」入口——
   * 没配作者令牌的宿主不该看到"点开就报错"的按钮。
   */
  readonly stats?: ((token: string, days: number | null) => Promise<DataResult<PlayStats>>) | undefined;
}

/** T42-b 回收站注入形状。三个动作对应 data 层三个方法，界面不拼 SQL、不猜状态。 */
export interface TrashOps {
  readonly list: () => Promise<DataResult<TrashedProjectSummary[]>>;
  readonly restore: (projectId: string) => Promise<DataResult<Project>>;
  readonly remove: (projectId: string) => Promise<DataResult<TrashedProjectSummary>>;
}

/** CAN-01b：素材库两个动作。`publicUrl` 给的是**能进文档**的长期地址，不是签名 URL */
export interface AssetOps {
  readonly list: (projectId: string) => Promise<DataResult<AssetSummary[]>>;
  readonly publicUrl: (assetId: string) => Promise<DataResult<AssetPublicUrl>>;
  /** T38-a：缩略图地址。由 publicUrl 推出（同目录 thumb.webp），取不到时由面板降级成图标 */
  readonly thumbUrl: (assetId: string) => Promise<DataResult<AssetPublicUrl>>;
  /** CAN-01c：删素材（行 + Storage 对象一起）；`deleteAsset` 已在 data 层，这里只做映射 */
  readonly remove: (assetId: string) => Promise<DataResult<void>>;
  /** AST-02：上传一个文件。顺序与失败语义在 `asset-upload.ts`，这里只映射到一个文件进/结果出 */
  readonly upload: (file: File) => Promise<DataResult<{ readonly assetId: string; readonly thumbFailed?: true }>>;
}

export interface SaveTarget {
  readonly api: Pick<DataApi, "getDoc" | "saveDoc">;
  readonly projectId: string;
  readonly storage?: StorageLike | undefined;
  /** 缺省则界面不提供「历史」入口（fixture / 模板态没有云端项目） */
  readonly versions?: VersionHistoryOps | undefined;
  /** 缺省则界面不提供「回收站」与「移到回收站」入口 */
  readonly trash?: TrashOps | undefined;
  /** 缺省则顶栏只能复制本地预览链接（整份 doc 塞进 URL），按钮文案会明说「未分享」 */
  readonly share?: ShareOps | undefined;
  /** 缺省则顶栏不出现「素材库」入口（fixture / 模板态没有云端项目，也就没有素材） */
  readonly assets?: AssetOps | undefined;
}

function memoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key: string): string | null => map.get(key) ?? null,
    setItem: (key: string, value: string): void => {
      map.set(key, value);
    },
    removeItem: (key: string): void => {
      map.delete(key);
    },
  } as unknown as StorageLike;
}

export function defaultStorage(): StorageLike {
  const candidate = (globalThis as { localStorage?: StorageLike }).localStorage;
  return candidate ?? memoryStorage();
}
