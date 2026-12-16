/**
 * `?s=` 分享令牌路由（T36-b）。
 *
 * 播放页不持有任何 Supabase 凭据：令牌解析走 Edge Function（service role 只在 Deno 侧），
 * 客户端只拿回一份 doc。所以这里只用匿名 fetch，**不 import @repo/data / supabase-js**——
 * 播放页首包不该为一条分享链接背上整个 data 层。
 *
 * 三条口径：
 * ① 令牌长度 32..128 先在客户端拦（与服务端同界），省一次 400 往返；
 * ② 404 一律同一句文案：服务端刻意不区分「不存在 / 已撤 / 已过期 / 项目已回收」，
 *    客户端也不许替它区分——一区分就等于把枚举做成 UI 能力；
 * ③ 200 的 body 必须过 parseDoc：链接是外部输入，不能当可信 doc 直接用。
 */
import { parseDoc } from "@repo/schema";
import type { Doc } from "@repo/schema";

export type ShareDocResult =
  | { readonly ok: true; readonly doc: Doc; readonly version: number }
  | { readonly ok: false; readonly message: string };

const TOKEN_MIN = 32;
const TOKEN_MAX = 128;

export const SHARE_NOT_FOUND_MESSAGE = "分享链接已失效或已被撤回";

/** `?s=` 令牌；没有或空白一律 null（空白当没写，不当「长度非法的令牌」） */
export function readShareToken(search: string): string | null {
  const raw = new URLSearchParams(search).get("s");
  if (raw === null) return null;
  const trimmed = raw.trim();
  return trimmed === "" ? null : trimmed;
}

export function shareDocEndpoint(baseUrl: string, token: string): string {
  return `${baseUrl.replace(/\/+$/, "")}/functions/v1/share-resolve?token=${encodeURIComponent(token)}`;
}

export async function fetchSharedDoc(
  token: string,
  baseUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ShareDocResult> {
  if (baseUrl === "") {
    return { ok: false, message: "缺少 VITE_SUPABASE_URL：播放页无法解析分享令牌" };
  }
  if (token.length < TOKEN_MIN || token.length > TOKEN_MAX) {
    return {
      ok: false,
      message: `?s= 长度不合法（${String(token.length)}，应为 ${String(TOKEN_MIN)}..${String(TOKEN_MAX)}）`,
    };
  }

  let response: Response;
  try {
    response = await fetchImpl(shareDocEndpoint(baseUrl, token), {
      headers: { accept: "application/json" },
    });
  } catch (error) {
    return { ok: false, message: `解析分享令牌失败：${error instanceof Error ? error.message : String(error)}` };
  }

  if (response.status === 404) return { ok: false, message: SHARE_NOT_FOUND_MESSAGE };
  if (response.status === 400) return { ok: false, message: "?s= 不是合法的分享令牌" };
  if (!response.ok) {
    return { ok: false, message: `解析分享令牌失败：HTTP ${String(response.status)}` };
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch (error) {
    return {
      ok: false,
      message: `分享接口返回的不是 JSON：${error instanceof Error ? error.message : String(error)}`,
    };
  }

  const body = payload as { doc?: unknown; version?: unknown };
  const version = typeof body.version === "number" ? body.version : 0;
  try {
    return { ok: true, doc: parseDoc(body.doc), version };
  } catch (error) {
    return {
      ok: false,
      message: `分享返回的文档不合法：${error instanceof Error ? error.message : String(error)}`,
    };
  }
}
