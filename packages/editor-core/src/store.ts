/**
 * 文档 store 与撤销栈（T14）。
 *
 * 只做状态容器与历史，不做命令语义：`applyCommand` / `invertCommand` 归 T26 / T27。
 * 撤销用 doc 快照对实现（`before` / `after` 各存一个引用），**不推导逆命令**——
 * 推导逆需要每条命令的语义，而那份语义此刻还不存在，先推导只会和 T26/T27 形成两套口径。
 *
 * 前提：doc 是不可变值。调用方每次修改都产出新对象（T26 的 applyCommand 会保证这一点），
 * 于是快照只是多存一个引用，不做深拷贝。
 */
import type { Doc } from "@repo/schema";

export const HISTORY_LIMIT = 100;

export interface CommitInput {
  readonly doc: Doc;
  readonly label: string;
}

export interface HistoryEntry {
  readonly label: string;
  readonly before: Doc;
  readonly after: Doc;
}

export interface HistoryDepth {
  readonly undo: number;
  readonly redo: number;
}

export interface DocStore {
  getDoc(): Doc;
  subscribe(listener: (doc: Doc) => void): () => void;
  commit(next: CommitInput): void;
  replace(next: Doc): void;
  undo(): Doc | null;
  redo(): Doc | null;
  canUndo(): boolean;
  canRedo(): boolean;
  getDepth(): HistoryDepth;
  reset(next: Doc): void;
}

export function createStore(initialDoc: Doc): DocStore {
  let doc = initialDoc;
  const undoStack: HistoryEntry[] = [];
  const redoStack: HistoryEntry[] = [];
  const listeners = new Set<(doc: Doc) => void>();

  const notify = (): void => {
    for (const listener of listeners) listener(doc);
  };

  return {
    getDoc: () => doc,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    commit: (next) => {
      if (next.doc === doc) return;
      undoStack.push({ label: next.label, before: doc, after: next.doc });
      if (undoStack.length > HISTORY_LIMIT) undoStack.shift();
      redoStack.length = 0;
      doc = next.doc;
      notify();
    },
    replace: (next) => {
      if (next === doc) return;
      doc = next;
      redoStack.length = 0;
      notify();
    },
    undo: () => {
      const entry = undoStack.pop();
      if (entry === undefined) return null;
      redoStack.push(entry);
      doc = entry.before;
      notify();
      return doc;
    },
    redo: () => {
      const entry = redoStack.pop();
      if (entry === undefined) return null;
      undoStack.push(entry);
      doc = entry.after;
      notify();
      return doc;
    },
    canUndo: () => undoStack.length > 0,
    canRedo: () => redoStack.length > 0,
    getDepth: () => ({ undo: undoStack.length, redo: redoStack.length }),
    reset: (next) => {
      doc = next;
      undoStack.length = 0;
      redoStack.length = 0;
      notify();
    },
  };
}
