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
/** 无 share 注入时的文案：必须能一眼看出「这条不是分享链接」 */
export const SHARE_LOCAL_LABEL = "复制本地预览链接（未分享）";

export function shareButtonLabel(mode: "token" | "local"): string {
  return mode === "token" ? SHARE_LABEL : SHARE_LOCAL_LABEL;
}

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
