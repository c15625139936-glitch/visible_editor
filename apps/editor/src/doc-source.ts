/**
 * editor 文档来源优先级链（T33-c）：`?doc=` > `env + getDoc` > `fixture`。
 *
 * 四种失败一律降级 fixture 并带 reason，绝不 throw、绝不白屏（26 §0.3 D4）。
 * `loadReader` 是注入口：单测注入 fake，运行时才动态 import `@repo/data`，
 * 以免 `@supabase/supabase-js` 进入 editor 首包（D3）。
 */
import type { Doc } from "@repo/schema";
import { decodeDocFromUrlParam } from "./share-link.ts";
import { INITIAL_DOC } from "./fixture.ts";

/** 第 4 值 `template`（T43-b 前置）：新建自模板的文档不经加载链，来源由运行时置位 */
export type DocSource = "url" | "data" | "fixture" | "template";

export type DocSourceReason =
  | "none"
  | "bad-url-param"
  | "no-env"
  | "loader-failed"
  | "get-doc-failed";

export interface DocReader {
  getDoc(projectId: string): Promise<
    | { readonly ok: true; readonly data: { readonly doc: Doc; readonly version: number } }
    | { readonly ok: false; readonly error: unknown }
  >;
}

/** getDoc 的读取上限：网络不通时不该让首屏空白等到重试跑完（离线实测约 7 秒） */
const DEFAULT_READ_TIMEOUT_MS = 2000;

/** 给读取加一个上限；超时按失败处理，由调用方走既有的 fixture 降级 */
function readWithTimeout<T>(promise: Promise<T>, ms: number, tag: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${tag} 超过 ${String(ms)}ms`));
    }, ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export interface LoadEditorDocDeps {
  readonly search: string;
  readonly env: { readonly url?: string | undefined; readonly key?: string | undefined };
  readonly loadReader?: (url: string, key: string) => Promise<DocReader>;
  /** 读取超时，默认 2 秒；单测可注入小值 */
  readonly readTimeoutMs?: number | undefined;
}

export interface LoadedDoc {
  readonly doc: Doc;
  readonly source: DocSource;
  readonly reason: DocSourceReason;
  readonly projectId: string;
}

export const DEFAULT_PROJECT_ID = "demo";

export function readProjectId(search: string): string {
  const value = new URLSearchParams(search).get("project");
  return value === null || value === "" ? DEFAULT_PROJECT_ID : value;
}

export async function loadEditorDoc(deps: LoadEditorDocDeps): Promise<LoadedDoc> {
  const projectId = readProjectId(deps.search);
  const fallback = (reason: DocSourceReason): LoadedDoc => ({
    doc: INITIAL_DOC,
    source: "fixture",
    reason,
    projectId,
  });

  const raw = new URLSearchParams(deps.search).get("doc");
  if (raw !== null && raw !== "") {
    try {
      return { doc: decodeDocFromUrlParam(raw), source: "url", reason: "none", projectId };
    } catch {
      return fallback("bad-url-param");
    }
  }

  const { url, key } = deps.env;
  const loadReader = deps.loadReader;
  if (url === undefined || url === "" || key === undefined || key === "" || loadReader === undefined) {
    return fallback("no-env");
  }

  let reader: DocReader;
  try {
    reader = await loadReader(url, key);
  } catch {
    return fallback("loader-failed");
  }

  const timeoutMs = deps.readTimeoutMs ?? DEFAULT_READ_TIMEOUT_MS;
  try {
    const result = await readWithTimeout(reader.getDoc(projectId), timeoutMs, "get-doc");
    if (!result.ok) return fallback("get-doc-failed");
    return { doc: result.data.doc, source: "data", reason: "none", projectId };
  } catch {
    return fallback("get-doc-failed");
  }
}
