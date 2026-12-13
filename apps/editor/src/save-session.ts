/**
 * T33-c 2a 保存会话的注入形状。
 *
 * 只描述「怎么存」：api 的两个方法、project 标识、可选存储实现。
 * 具体引擎在 `@repo/data` 的 `createAutosave`（防抖 / maxWait 上限 / 冲突停手 / 草稿落盘），
 * 这里不重复实现任何一条底线，否则两份口径必然漂移。
 */
import type { DataApi, StorageLike } from "@repo/data";

export interface SaveTarget {
  readonly api: Pick<DataApi, "getDoc" | "saveDoc">;
  readonly projectId: string;
  readonly storage?: StorageLike | undefined;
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
