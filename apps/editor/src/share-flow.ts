/**
 * 分享两条路的纯逻辑（T36-c）。
 *
 * 这个项目里「分享」有两种东西，**语义完全不同**，最容易混成一种：
 *
 * - **本地预览链接** `?doc=<base64url>`：整份文档塞进 URL。只在没有云端会话时出现
 *   （fixture / 模板 / 没配 Supabase）。不可撤回、不可统计，doc 一大还会撞
 *   Node dev server 的请求行上限（实测 44.8KB / 44804 字符时回 431）。
 * - **分享令牌** `?s=<token>`：一条钉在某个已保存版本的库行。可撤回、会过期，
 *   服务端解析后回 doc，doc 不进 URL。
 *
 * 所以「按钮该说什么话」不能只由有没有令牌决定，还要由**保存会话此刻能不能钉版本**决定：
 * 版本为 0（云端还没建行）或正处在 pending/saving 时生成的令牌会指向上一版，
 * 链接能打开、内容却旧——这比生成失败更难被发现，必须在发请求之前拦住。
 */
import type { AutosaveStatus } from "@repo/data";

export const SHARE_LABEL = "生成分享链接";
/** 已有一条生效令牌时的文案（T36-e）：同一个按钮换语义，比再加一个按钮更不含糊 */
export const SHARE_REVOKE_LABEL = "撤回分享链接";
/** 无 share 注入时的文案：必须能一眼看出「这条不是分享链接」 */
export const SHARE_LOCAL_LABEL = "复制本地预览链接（未分享）";

export type ShareButtonMode = "local" | "token" | "revoke";

export function shareButtonLabel(mode: ShareButtonMode): string {
  if (mode === "local") return SHARE_LOCAL_LABEL;
  if (mode === "revoke") return SHARE_REVOKE_LABEL;
  return SHARE_LABEL;
}

/**
 * 按钮此刻是哪一态（T36-e）。三种态是互斥的，判据只有两个输入：
 *
 * - 没有 `share` 注入 -> `local`（只能复制本地预览，文案必须写「未分享」）；
 * - 有注入但**查不到生效令牌** -> `token`（可生成）；
 * - 有注入且查到生效令牌 -> `revoke`（可撤回）。
 *
 * 为什么"生成"和"撤回"要占同一个按钮：库里一个项目只有一条生效令牌
 * （`share_tokens_one_live_idx` 是 `(project_id) WHERE revoked_at_ms IS NULL` 的部分唯一索引），
 * 所以"再生成一条"的真实语义就是"换掉旧的"——那本质上是一次撤回 + 一次生成，
 * 把它显示成"生成分享链接"会让人以为自己又多了一条，而旧链接其实已经悄悄失效了。
 */
export function shareModeOf(hasShare: boolean, hasLiveToken: boolean): ShareButtonMode {
  if (!hasShare) return "local";
  return hasLiveToken ? "revoke" : "token";
}

/** 令牌在界面上的短号：72 位全打印会在顶栏撑开一整行 */
export function shortToken(token: string): string {
  return token.length <= 12 ? token : `${token.slice(0, 4)}…${token.slice(-4)}`;
}

/**
 * T36-g 分享令牌的默认有效期：**7 天**。
 *
 * 为什么不是"不限期"：令牌是**能打开作品的凭据**。永久链接一旦被转发出去就再也收不回——
 * 撤回只在用户自己想起来时才发生。7 天覆盖"发出去、对方过几天再看"的真实场景，
 * 又不至于让一条链接在半年后仍然能打开用户的作品。
 *
 * 为什么放在界面层而不是数据层：库里现存令牌（含本项目所有历史行）都是
 * `expiresAtMs: null`（不限期），数据层的**默认必须保持 null**，否则会静默改写历史语义；
 * "新生成的默认 7 天"是产品决定，由调用方显式传 `expiresAtMs`。
 * 于是两类链接在界面上必须分开说：新链接「有效期至 X」，旧链接「不限期」。
 * 写死"7 天内有效"会撒谎——那对老链接不成立。
 */
export const SHARE_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** 新建令牌的到期时刻（毫秒）。纯加法，便于单测把"7 天"这个数钉死 */
export function shareExpiresAt(nowMs: number): number {
  return nowMs + SHARE_TOKEN_TTL_MS;
}

function pad2(n: number): string {
  return n < 10 ? `0${String(n)}` : String(n);
}

/**
 * 到期时刻的可读形式 `YYYY-MM-DD HH:mm`，**取本地时区**：
 * "什么时候失效"是给人看的，用户换算 UTC 只会更难判断。
 * 只到分钟——秒位对"还能用多久"没有意义，却会让文案多出 5 个字符。
 */
export function formatExpiresAt(expiresAtMs: number): string {
  const d = new Date(expiresAtMs);
  return `${String(d.getFullYear())}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/**
 * 生效中的令牌说明：必须带上钉住的版本**和还能用多久**。
 * 少了版本，用户不知道分享的是哪一版；少了到期，不知道这条链接什么时候会自己失效。
 * `expiresAtMs === null` 是历史行（不限期），必须直说"旧链接"，不能伪装成 7 天。
 */
export function liveTokenNote(token: string, docVersion: number, expiresAtMs: number | null): string {
  const pinned = `当前在生效：${shortToken(token)}（钉在 v${String(docVersion)}）`;
  if (expiresAtMs === null) return `${pinned}　旧链接：不限期`;
  return `${pinned}　有效期至 ${formatExpiresAt(expiresAtMs)}`;
}

/** 刚生成完的那句：同样要说清"钉在哪一版、哪天失效"，否则用户只有"生成成功"没有"生成到什么时候" */
export function shareCreatedNote(docVersion: number, expiresAtMs: number): string {
  return `已生成分享链接（钉在 v${String(docVersion)}，有效期至 ${formatExpiresAt(expiresAtMs)}）；按钮会变成「撤回分享链接」，点它旧链接立即失效`;
}

export const SHARE_REVOKED_NOTE = "已撤回：旧链接现在打开会显示「已失效或已被撤回」";

function trimSlash(base: string): string {
  return base.replace(/\/+$/, "");
}

/** 播放页的令牌入口。令牌走 encodeURIComponent：72 位里仍可能出现 `-_`，不该被二次解释 */
export function shareUrl(playerBase: string, token: string): string {
  return `${trimSlash(playerBase)}/?s=${encodeURIComponent(token)}`;
}

/** 本地预览入口：`docParam` 必须是 `encodeDocToUrlParam` 的产物，本函数不再编码一次 */
export function localPreviewUrl(playerBase: string, docParam: string): string {
  return `${trimSlash(playerBase)}/?doc=${docParam}`;
}

/**
 * 能不能现在生成分享链接；返回 null 表示可以，否则是展示给人的原因。
 *
 * 顺序有意义：冲突与离线优先于「等保存完成」——前者不会自己好，
 * 报一句「等这次保存」会让用户一直等下去。
 */
export function shareBlocker(status: AutosaveStatus | null, version: number): string | null {
  if (status === null) return "没有接入云端保存会话：只能复制本地预览链接";
  if (status.state === "conflict") return "先解决保存冲突（本地与云端版本已经分叉）";
  if (status.state === "offline") return "当前离线（保存正在重试），等恢复后再生成链接";
  if (status.state === "pending" || status.state === "saving") {
    return "等这次保存完成：链接钉住的是已保存的版本";
  }
  if (version <= 0) return "作品还没在云端建行，先等第一次保存完成";
  return null;
}
