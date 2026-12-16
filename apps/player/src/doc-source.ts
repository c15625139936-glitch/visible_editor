/**
 * 播放页的文档来源：`?doc=` 与 `#doc=` 两个容器（T33 §1.4 / T40-e）。
 *
 * 编码器在 `apps/editor/src/share-link.ts` 一处、解码器在本文件一处——**没有第三份**。
 * 播放页不许 import 编辑器的源码（app 依赖 app 会让 vite 跨包构建断），也不许自带
 * 一份 doc 常量（那是同一份文档的第二份定义，P5/P6 会在错 doc 上"通过"）。
 *
 * 解析失败**必须抛错**，由页面显示原文；静默回退到空文档等于让判据在错的东西上变绿。
 */
import { parseDoc } from "@repo/schema";
import type { Doc } from "@repo/schema";

export type DocResult =
  | { readonly ok: true; readonly doc: Doc }
  | { readonly ok: false; readonly message: string };

function base64UrlToBytes(value: string): Uint8Array {
  const restored = value.replace(/-/g, "+").replace(/_/g, "/");
  const padding = (4 - (restored.length % 4)) % 4;
  const binary = atob(restored + "=".repeat(padding));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

/**
 * 取出文档参数：先看查询串，再看片段。
 *
 * 两个容器承载同一份东西，优先级**查询串在前**——旧链接（`?doc=`）行为不变，
 * 片段是新入口：fragment 不会进入请求行，所以不受 dev server 16KB 请求行上限的约束
 * （`?doc=` 在 45798 字符时回 431，见 e2e/t40-frame-budget 的读数）。
 * 只取一处，不做"合并/拼接"：两份参数拼在一起只会得到一份谁都不认识的 base64。
 */
export function readDocParam(search: string, hash = ""): string {
  const fromQuery = (new URLSearchParams(search).get("doc") ?? "").trim();
  if (fromQuery !== "") return fromQuery;
  const fromFragment = (new URLSearchParams(hash.replace(/^#/u, "")).get("doc") ?? "").trim();
  return fromFragment;
}

export function parseDocFromSearch(search: string, hash = ""): Doc {
  const raw = readDocParam(search, hash);
  if (raw === "") {
    throw new Error("缺少 ?doc=（或 #doc=）参数：播放页只播 URL 带过来的文档，不内置任何一份");
  }

  let decoded = "";
  try {
    decoded = new TextDecoder().decode(base64UrlToBytes(raw));
  } catch (error) {
    throw new Error(`?doc= 不是合法的 base64url：${(error as Error).message}`);
  }

  let json: unknown;
  try {
    json = JSON.parse(decoded);
  } catch (error) {
    throw new Error(`?doc= 解出来不是 JSON：${(error as Error).message}`);
  }

  try {
    return parseDoc(json);
  } catch (error) {
    throw new Error(`?doc= 解出的文档不合法：${(error as Error).message}`);
  }
}

/** `?t=` 起始毫秒：判据输入，不是进度条（T34 才做拖拽）。非法一律回 0，不抛错 */
export function readStartMs(search: string): number {
  const raw = new URLSearchParams(search).get("t");
  if (raw === null || raw === "") return 0;
  const value = Number(raw);
  return Number.isInteger(value) && value >= 0 ? value : 0;
}

export function readDocResult(search: string, hash = ""): DocResult {
  try {
    return { ok: true, doc: parseDocFromSearch(search, hash) };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
}
