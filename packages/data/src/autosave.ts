/**
 * 自动保存引擎（T24 / CHG-034）。框架无关的纯 TS：不依赖任何 UI 框架，
 * 不读全局时钟与浏览器存储（时间与存储全走 deps 注入）。
 *
 * 四条底线各由实现里的明确动作保证，并在 autosave.test.ts 逐条有对应用例（不接受"写了就行"）：
 *  ① D2 baseVersion 仅在 saveDoc 返回 ok 时推进——发请求不算成功；
 *  ② D3 CONFLICT → conflict 态、停止一切重试、暴露 cause.current，等用户 acceptServer；
 *  ③ D4 任何 ok:false 先 writeDraft 落盘，再排重试——顺序反了关页即丢；
 *  ④ D6 防抖 debounceMs + 上限 maxWaitMs：持续改动到点必发一次，不许无限推迟。
 */
import type { Doc } from "@repo/schema";
import type { DataApi, DocRecord, ProjectId } from "./api";
import type { DataResult } from "./errors";
import {
  clearDraft,
  readDraft,
  writeDraft,
  type Draft,
  type StorageLike,
} from "./draft";

export type { StorageLike } from "./draft";

export type AutosaveState = "idle" | "pending" | "saving" | "saved" | "conflict" | "offline";

export type AutosaveStatus = {
  readonly state: AutosaveState;
  readonly lastSavedAtMs?: number;
  readonly pendingSinceMs?: number;
  readonly conflict?: { readonly current: DocRecord };
};

export type AutosaveDeps = {
  readonly api: Pick<DataApi, "getDoc" | "saveDoc">;
  readonly storage: StorageLike;
  readonly now: () => number;
  readonly debounceMs?: number;
  readonly maxWaitMs?: number;
  readonly retryDelaysMs?: readonly number[];
};

export interface Autosave {
  onChange(doc: Doc): void;
  flush(): Promise<void>;
  hydrate(projectId: ProjectId): Promise<DataResult<{ readonly state: AutosaveState }>>;
  flushToDraft(): void;
  acceptServer(): void;
  discardDraft(): void;
  /**
   * 外部写入成功（回滚 / 导入）后把基线对齐到该记录（T41-b）。
   * 本方法只管会话状态，**不动界面文档**：调用方必须紧接着把 store 换成 `record.doc`。
   * 顺序有讲究：先 adopt 再换文档 —— 换文档触发的 onChange 会因为引用相同被 D10 幂等跳过；
   * 反过来的话会先排一次以旧基线为准的保存，虽然随后被清掉，但等于白算一轮。
   */
  adopt(record: DocRecord): void;
  /** 当前乐观锁基线（0 = 尚未建行）。回滚要把这个值当 expectedVersion 传出去。 */
  version(): number;
  status(): AutosaveStatus;
  subscribe(listener: (s: AutosaveStatus) => void): () => void;
}

export type CreateAutosave = (deps: AutosaveDeps) => Autosave;

const DEFAULT_DEBOUNCE_MS = 500;
const DEFAULT_MAX_WAIT_MS = 2000;
const DEFAULT_RETRY_DELAYS_MS: readonly number[] = [1000, 2000, 4000];

type Timer = ReturnType<typeof setTimeout>;

/** CONFLICT 时从 DataError.cause 取回服务器记录；结构不符则不带（界面按无 current 处理）。 */
function currentFromCause(cause: unknown): DocRecord | undefined {
  if (typeof cause === "object" && cause !== null && "current" in cause) {
    const c = (cause as { current: unknown }).current;
    if (typeof c === "object" && c !== null && "version" in c && "doc" in c) {
      return c as DocRecord;
    }
  }
  return undefined;
}

export const createAutosave: CreateAutosave = (deps) => {
  const { api, storage, now } = deps;
  const debounceMs = deps.debounceMs ?? DEFAULT_DEBOUNCE_MS;
  const maxWaitMs = deps.maxWaitMs ?? DEFAULT_MAX_WAIT_MS;
  const retryDelaysMs = deps.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;

  // ---- 可变状态 ----
  let projectId: ProjectId | undefined;
  let baseVersion = 0;
  let currentDoc: Doc | null = null; // 内存只保留最新一份（D5/禁止清单）
  let lastQueuedDoc: Doc | null = null; // D10 幂等：同一引用重复传入不算变化
  let state: AutosaveState = "idle";
  let lastSavedAtMs: number | undefined;
  let dirtySinceMs: number | undefined; // 有未保存改动的起点，喂 status().pendingSinceMs
  let conflict: { readonly current: DocRecord } | undefined;

  let inFlight = false;
  let dirty = false; // in-flight 期间又来改动
  let debounceTimer: Timer | undefined;
  let seriesStartMs: number | undefined; // 本轮防抖序列起点，算 maxWait 截止（区别于 dirtySinceMs）
  let retryTimer: Timer | undefined;
  let retryAttempt = 0;

  const listeners = new Set<(s: AutosaveStatus) => void>();

  function status(): AutosaveStatus {
    return {
      state,
      ...(lastSavedAtMs !== undefined ? { lastSavedAtMs } : {}),
      ...(dirtySinceMs !== undefined ? { pendingSinceMs: dirtySinceMs } : {}),
      ...(state === "conflict" && conflict !== undefined ? { conflict } : {}),
    };
  }

  function notify(): void {
    const snap = status();
    for (const listener of [...listeners]) listener(snap);
  }

  function setState(next: AutosaveState): void {
    if (state !== next) {
      state = next;
      notify();
    }
  }

  function markDirty(): void {
    if (dirtySinceMs === undefined) dirtySinceMs = now();
  }

  function clearDirty(): void {
    dirtySinceMs = undefined;
  }

  // 落盘可能因配额（QuotaExceededError）或隐私模式（SecurityError）而抛——这里吞掉异常并
  // 回报成败：落盘失败与网络失败同一种降级（内存改动保留、不外抛），绝不击穿"引擎不抛异常"。
  function persistDraft(): boolean {
    if (projectId === undefined || currentDoc === null) return false;
    const draft: Draft = { doc: currentDoc, baseVersion, savedAtMs: now() };
    try {
      writeDraft(storage, projectId, draft);
      return true;
    } catch {
      return false;
    }
  }

  function clearTimers(): void {
    if (debounceTimer !== undefined) {
      clearTimeout(debounceTimer);
      debounceTimer = undefined;
    }
    if (retryTimer !== undefined) {
      clearTimeout(retryTimer);
      retryTimer = undefined;
    }
  }

  // ---- 防抖 + 上限（D6）----
  function scheduleSave(): void {
    markDirty();
    if (seriesStartMs === undefined) seriesStartMs = now();
    if (debounceTimer !== undefined) clearTimeout(debounceTimer);
    const dueByDebounce = now() + debounceMs;
    const dueByMaxWait = seriesStartMs + maxWaitMs;
    const delay = Math.max(0, Math.min(dueByDebounce, dueByMaxWait) - now());
    debounceTimer = setTimeout(() => {
      debounceTimer = undefined;
      seriesStartMs = undefined;
      void attemptSave();
    }, delay);
    setState("pending");
  }

  function scheduleRetry(): void {
    if (retryAttempt >= retryDelaysMs.length) return; // 耗尽：留在 offline，pendingSinceMs 保留
    const delay = retryDelaysMs[retryAttempt] as number;
    retryAttempt += 1;
    retryTimer = setTimeout(() => {
      retryTimer = undefined;
      void attemptSave();
    }, delay);
  }

  // ---- 核心：单飞行保存 ----
  async function attemptSave(): Promise<void> {
    if (projectId === undefined || currentDoc === null) return;
    if (state === "conflict") return; // D3：冲突态不再自动存
    if (inFlight) {
      dirty = true; // D5：期间改动记 dirty，完成后补存
      return;
    }
    inFlight = true;
    setState("saving");
    const expected = baseVersion; // 本次飞行绑定的基线
    const docToSend = currentDoc;
    const res = await api.saveDoc(projectId, docToSend, expected);
    inFlight = false;

    if (res.ok) {
      baseVersion = res.data.version; // ① D2：只有 ok 才推进基线
      lastSavedAtMs = now();
      clearDraft(storage, projectId); // 落盘清理（B5）
      clearDirty();
      retryAttempt = 0;
      seriesStartMs = undefined;
      setState("saved");
      notify();
      if (dirty) {
        dirty = false;
        void attemptSave(); // D5：完成后立刻补存最新一份
      }
      return;
    }

    // ③ D4：任何失败先落盘，再决定后续。persistDraft 已吞掉存储异常：
    //   落盘失败与网络失败同走下面的 offline 降级（内存 currentDoc 保留、dirtySinceMs 不清）。
    persistDraft();
    const code = res.error.code;
    if (code === "CONFLICT") {
      // ② D3：停止一切重试，交回界面。
      const server = currentFromCause(res.error.cause);
      conflict = server !== undefined ? { current: server } : undefined;
      seriesStartMs = undefined;
      setState("conflict");
      notify();
      return;
    }
    // NETWORK / UNKNOWN / VALIDATION 等：离线 + 退避重试。
    setState("offline");
    notify();
    scheduleRetry();
  }

  return {
    onChange(doc) {
      if (doc === lastQueuedDoc) return; // D10 幂等：同一引用不算变化
      lastQueuedDoc = doc;
      currentDoc = doc;
      if (state === "conflict") {
        // 冲突未决期间不自动提交；仅保留最新本地内容并落盘（B6 #3 不丢改动）。
        persistDraft();
        markDirty();
        notify();
        return;
      }
      scheduleSave();
    },

    async flush() {
      if (state === "conflict") return; // B8 落后分支：flush 不产生写入
      clearTimers();
      seriesStartMs = undefined;
      await attemptSave();
    },

    async hydrate(pid) {
      projectId = pid;
      const draft = readDraft(storage, pid);
      const res = await api.getDoc(pid);

      if (!res.ok) {
        if (res.error.code === "NOT_FOUND") {
          // 首次创建：baseVersion=0；有草稿则保留为 pending，无草稿则 idle。
          baseVersion = 0;
          if (draft !== null) {
            currentDoc = draft.doc;
            lastQueuedDoc = draft.doc;
            markDirty();
            setState("pending");
          } else {
            setState("idle");
          }
          notify();
          return { ok: true, data: { state } };
        }
        return res; // 其它错误（NETWORK 等）原样交回，hydrate 失败不臆测状态
      }

      const server = res.data; // DocRecord
      if (draft === null) {
        // 行1：无草稿 + getDoc ok。
        baseVersion = server.version;
        currentDoc = null;
        lastQueuedDoc = null;
        clearDirty();
        setState("idle");
        notify();
        return { ok: true, data: { state } };
      }

      currentDoc = draft.doc;
      lastQueuedDoc = draft.doc;
      if (draft.baseVersion === server.version) {
        // 行2：草稿基于当前版本，可续存。
        baseVersion = server.version;
        markDirty();
        setState("pending");
      } else if (draft.baseVersion < server.version) {
        // 行3：别人改过 → 冲突停手，暴露 server，不自动提交。
        baseVersion = draft.baseVersion;
        conflict = { current: server };
        markDirty();
        setState("conflict");
      } else {
        // 行4：draft.baseVersion > server.version，不可能态 → 按冲突处理，带 pendingSinceMs 便于排查。
        baseVersion = draft.baseVersion;
        conflict = { current: server };
        markDirty();
        setState("conflict");
      }
      notify();
      return { ok: true, data: { state } };
    },

    flushToDraft() {
      // D9：只同步写 storage，不发网络。
      persistDraft();
    },

    acceptServer() {
      if (projectId === undefined) return;
      if (conflict !== undefined) {
        baseVersion = conflict.current.version; // 采纳服务器版本为新的基线
        currentDoc = conflict.current.doc; // 本地内容对齐到服务器
        lastQueuedDoc = conflict.current.doc;
      }
      clearDraft(storage, projectId); // B7：删本地草稿
      conflict = undefined;
      clearDirty();
      dirty = false;
      clearTimers();
      seriesStartMs = undefined;
      setState("idle");
      notify();
    },

    discardDraft() {
      if (projectId === undefined) return;
      clearDraft(storage, projectId); // B7：删本地草稿
      // 与 acceptServer 的唯一区别：baseVersion 不动（本地放弃，基线保持原值）。
      currentDoc = null;
      lastQueuedDoc = null;
      conflict = undefined;
      clearDirty();
      dirty = false;
      clearTimers();
      seriesStartMs = undefined;
      setState("idle");
      notify();
    },

    adopt(record) {
      if (projectId === undefined) return;
      baseVersion = record.version;
      currentDoc = record.doc;
      lastQueuedDoc = record.doc;
      conflict = undefined;
      clearDirty();
      dirty = false;
      clearTimers();
      seriesStartMs = undefined;
      retryAttempt = 0;
      // 库里已经是这份内容，草稿再留着就是"过期内容"：下次 hydrate 会把它当 pending 推上去。
      clearDraft(storage, projectId);
      lastSavedAtMs = now();
      setState("saved");
      notify();
    },

    version() {
      return baseVersion;
    },

    status,

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
};
