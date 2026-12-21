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
 * ④ 请求必须带 Supabase 的**公开** anon key（`apikey` + `Authorization: Bearer`）：
 *    网关默认校验 API key，裸请求是 401——第一次真栈 e2e 就撞在这条上。
 * ⑤ 非 404/400 的失败要**说清是谁在拒绝**（T36-f）：401/403 是网关没放行、503 是
 *    worker 没启动、502/504 是网关上游不可达。三种都曾长成同一句「HTTP xxx」，
 *    而三种的下一步动作完全不同（查配置 / 重启容器 / 等一会儿），不允许混成一句。
 */
import { parseDoc } from "@repo/schema";
import type { Doc } from "@repo/schema";

/** 档位（`T61`）：`link` = `?s=<token>`，`public` = `?p=<slug>`。服务端回什么就是什么 */
export type ShareTier = "link" | "public";

export type ShareDocResult =
  | {
      readonly ok: true;
      readonly doc: Doc;
      readonly version: number;
      readonly tier: ShareTier;
      /**
       * 下载开关。服务端没给这个字段（旧版本函数）按 **true** 处理：
       * 老行为是"都能导出"，缺字段时收紧会让既有链接突然不能导出。
       */
      readonly downloadAllowed: boolean;
    }
  | { readonly ok: false; readonly message: string };

const TOKEN_MIN = 32;
const TOKEN_MAX = 128;
const SLUG_MIN = 22;
const SLUG_MAX = 64;

/**
 * 分享接口的调用配置。
 *
 * `anonKey` 是 Supabase 的**公开** anon key：每个 Supabase web 应用都会把它打进前端包，
 * 它不是密钥——真正的凭据是分享令牌本身，service role 只在 Deno 侧。
 * 但 Edge Function 网关默认校验 API key（`apikey` 头或 `Authorization: Bearer <key>`），
 * 裸请求直接 401。所以这一层必须带它，并且**缺了就早退**：
 * 让 401 以「HTTP 401」这种无名形式出现在播放页上，排查会从"缺配置"漂到"服务端挂了"。
 */
export interface ShareDocConfig {
  readonly url: string;
  readonly anonKey: string;
}

export const SHARE_NOT_FOUND_MESSAGE = "分享链接已失效或已被撤回";

/** 网关没放行：与令牌无关（令牌错只可能是 404），必须指向配置而不是链接 */
export const SHARE_GATEWAY_REJECTED_MESSAGE =
  "分享服务拒绝了请求：网关没有放行（检查播放页的 VITE_SUPABASE_ANON_KEY 是否配好）";

/** worker 启动失败：容器可能是 Up 的，别据此判断「服务正常」 */
export const SHARE_WORKER_DOWN_MESSAGE =
  "分享服务没有启动：Edge Function 的 worker 启动失败（BOOT_ERROR）——本地栈请重启 edge runtime，线上请稍后重试";

export const SHARE_UPSTREAM_DOWN_MESSAGE = "分享服务暂时不可用：网关没有健康的函数上游（HTTP 503），稍后重试";

/** 只有 5xx 才读 body：`{"code":"BOOT_ERROR"}` 与「网关无上游」同一状态码，靠它分开 */
async function readErrorCode(response: Response): Promise<string | null> {
  try {
    const parsed = JSON.parse(await response.text()) as { code?: unknown };
    return typeof parsed.code === "string" ? parsed.code : null;
  } catch {
    return null;
  }
}

/** `?p=` 公开页 slug；没有或空白一律 null（与 `?s=` 同一口径） */
export function readPublicSlug(search: string): string | null {
  const raw = new URLSearchParams(search).get("p");
  if (raw === null) return null;
  const trimmed = raw.trim();
  return trimmed === "" ? null : trimmed;
}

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

/** 公开页入口（`T61`）：`?p=<slug>` 走同一个函数，只是把凭据换成 slug */
export function publicDocEndpoint(baseUrl: string, slug: string): string {
  return `${baseUrl.replace(/\/+$/, "")}/functions/v1/share-resolve?slug=${encodeURIComponent(slug)}`;
}

/** 一次解析的输入：要么令牌，要么公开页 slug（两者互斥，与 `doc-route` 的裁决同源） */
type ShareRequest =
  | { readonly kind: "link"; readonly token: string }
  | { readonly kind: "public"; readonly slug: string };

async function fetchShared(
  request: ShareRequest,
  config: ShareDocConfig,
  fetchImpl: typeof fetch,
): Promise<ShareDocResult> {
  if (config.url === "") {
    return { ok: false, message: "缺少 VITE_SUPABASE_URL：播放页无法解析分享令牌" };
  }
  if (config.anonKey === "") {
    return {
      ok: false,
      message: "缺少 VITE_SUPABASE_ANON_KEY：Edge Function 网关校验 API key，裸请求会 401",
    };
  }
  if (request.kind === "link") {
    const { token } = request;
    if (token.length < TOKEN_MIN || token.length > TOKEN_MAX) {
      return {
        ok: false,
        message: `?s= 长度不合法（${String(token.length)}，应为 ${String(TOKEN_MIN)}..${String(TOKEN_MAX)}）`,
      };
    }
  } else {
    const { slug } = request;
    if (slug.length < SLUG_MIN || slug.length > SLUG_MAX) {
      return {
        ok: false,
        message: `?p= 长度不合法（${String(slug.length)}，应为 ${String(SLUG_MIN)}..${String(SLUG_MAX)}）`,
      };
    }
  }

  const endpoint =
    request.kind === "link"
      ? shareDocEndpoint(config.url, request.token)
      : publicDocEndpoint(config.url, request.slug);

  let response: Response;
  try {
    response = await fetchImpl(endpoint, {
      // 两个头都带：网关接受 `apikey` 或 `Authorization`，而 supabase-js 自己也是这么发的
      headers: {
        accept: "application/json",
        apikey: config.anonKey,
        authorization: `Bearer ${config.anonKey}`,
      },
    });
  } catch (error) {
    return { ok: false, message: `解析分享令牌失败：${error instanceof Error ? error.message : String(error)}` };
  }

  if (response.status === 404) return { ok: false, message: SHARE_NOT_FOUND_MESSAGE };
  if (response.status === 400) {
    return {
      ok: false,
      message: request.kind === "link" ? "?s= 不是合法的分享令牌" : "?p= 不是合法的公开页地址",
    };
  }
  if (response.status === 401 || response.status === 403) {
    return { ok: false, message: SHARE_GATEWAY_REJECTED_MESSAGE };
  }
  if (response.status === 503) {
    const code = await readErrorCode(response);
    return { ok: false, message: code === "BOOT_ERROR" ? SHARE_WORKER_DOWN_MESSAGE : SHARE_UPSTREAM_DOWN_MESSAGE };
  }
  if (response.status === 502 || response.status === 504) {
    return {
      ok: false,
      message: `分享服务暂时不可用：网关上游超时（HTTP ${String(response.status)}），稍后重试`,
    };
  }
  if (!response.ok) {
    // 其余 5xx 保留状态码：对着服务端日志查，比任何猜测都准
    return { ok: false, message: `分享服务出错：HTTP ${String(response.status)}（稍后重试）` };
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

  const body = payload as { doc?: unknown; version?: unknown; tier?: unknown; download?: unknown };
  const version = typeof body.version === "number" ? body.version : 0;
  const tier: ShareTier = body.tier === "public" ? "public" : "link";
  // 只有明确 `false` 才关；缺字段 = 老版本函数 = 保持"可下载"
  const downloadAllowed = body.download !== false;
  try {
    return { ok: true, doc: parseDoc(body.doc), version, tier, downloadAllowed };
  } catch (error) {
    return {
      ok: false,
      message: `分享返回的文档不合法：${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

/** `?s=<token>`：钉版本、可撤回、有 TTL */
export function fetchSharedDoc(
  token: string,
  config: ShareDocConfig,
  fetchImpl: typeof fetch = fetch,
): Promise<ShareDocResult> {
  return fetchShared({ kind: "link", token }, config, fetchImpl);
}

/** `?p=<slug>`：公开页（`T61`），无 TTL、钉版本、带下载开关 */
export function fetchPublicDoc(
  slug: string,
  config: ShareDocConfig,
  fetchImpl: typeof fetch = fetch,
): Promise<ShareDocResult> {
  return fetchShared({ kind: "public", slug }, config, fetchImpl);
}
