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

export type DocSource = "url" | "data" | "fixture";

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

export interface LoadEditorDocDeps {
  readonly search: string;
  readonly env: { readonly url?: string | undefined; readonly key?: string | undefined };
  readonly loadReader?: (url: string, key: string) => Promise<DocReader>;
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

  try {
    const result = await reader.getDoc(projectId);
    if (!result.ok) return fallback("get-doc-failed");
    return { doc: result.data.doc, source: "data", reason: "none", projectId };
  } catch {
    return fallback("get-doc-failed");
  }
}
