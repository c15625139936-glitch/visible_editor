/**
 * 本地草稿读写（T24 / CHG-034 D7、D9）。
 *
 * `StorageLike` 是本模块对"可注入的键值存储"的最小抽象：浏览器侧传宿主存储实现，
 * Node/测试侧传内存 Map。引擎只认这个接口，绝不直接引用全局浏览器对象（D7）。
 *
 * 草稿键带 `projectId`：`autosave:{projectId}`。不带的话切项目会把 A 的草稿恢复进 B。
 * 值是 `{ doc, baseVersion, savedAtMs }` 的 JSON 字符串。
 */
import { coerceDoc, type Doc } from "@repo/schema";
import type { ProjectId } from "./api";

/** 注入式键值存储的最小面；浏览器原生存储实现天然满足。 */
export type StorageLike = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
};

/** 一份本地草稿快照。baseVersion 记录这份 doc 是基于服务端哪个版本改的。 */
export type Draft = {
  readonly doc: Doc;
  readonly baseVersion: number;
  readonly savedAtMs: number;
};

/** 草稿键：项目维度隔离。 */
export function draftKey(projectId: ProjectId): string {
  return `autosave:${projectId}`;
}

// 草稿是我们自己写进去的缓存，信封只做结构窄化（数字 / 对象）；
// doc 的领域形态交给 `coerceDoc`（X14-b）——草稿可能是旧版本应用写下的，
// 直接进 store 就是白屏，修得动就修、修不动就丢弃。
function isDraftShape(value: unknown): value is Draft {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.baseVersion === "number" &&
    typeof v.savedAtMs === "number" &&
    typeof v.doc === "object" &&
    v.doc !== null
  );
}

/** 读草稿；无键、非法 JSON、结构不符一律当"无草稿"返回 null（缓存不可信即丢弃，不抛）。 */
export function readDraft(storage: StorageLike, projectId: ProjectId): Draft | null {
  const raw = storage.getItem(draftKey(projectId));
  if (raw === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isDraftShape(parsed)) return null;
  try {
    return { ...parsed, doc: coerceDoc(parsed.doc).doc };
  } catch {
    // 修不动的草稿丢弃：缓存不可信即丢弃，不阻塞打开（下一次 autosave 会覆写）
    return null;
  }
}

/** 写草稿（同步，能活过刷新与关页——D4/D9 的落盘就靠它）。 */
export function writeDraft(storage: StorageLike, projectId: ProjectId, draft: Draft): void {
  storage.setItem(draftKey(projectId), JSON.stringify(draft));
}

/** 清草稿（保存成功 / 采纳服务器 / 丢弃本地后调用）。 */
export function clearDraft(storage: StorageLike, projectId: ProjectId): void {
  storage.removeItem(draftKey(projectId));
}
