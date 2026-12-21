/**
 * 公开页的收录口径（`T61 = P-04`）：**不允许搜索引擎收录**。
 *
 * 做法只有一层：往 `<head>` 里插 `<meta name="robots" content="noindex,nofollow">`。
 * 它什么时候有效、什么时候无效，必须说清，否则会变成"以为拦住了"：
 *
 * - 现代爬虫（Googlebot / Bingbot）**会执行 JS**，所以运行时插 meta 对它们有效；
 * - 只看 HTML 的抓取器（多数社交平台预览、老爬虫）看不到运行时的 DOM，**无效**；
 * - 真正的硬手段是响应头 `X-Robots-Tag` 或服务端渲染里就带 noindex，这需要把播放页
 *   放到能控响应头的地方（现在的静态托管做不到）。所以这条是**产品口径**，
 *   与下载开关同性质：能挡住"被搜到"，挡不住"拿到链接就能看"。
 *
 * 只对 `public` 档做。`?s=` 令牌链接是私域链接，本身不该出现在索引里，但它不需要
 * 额外的 noindex 语义——令牌随时可撤，且带 TTL。
 */
import type { ShareTier } from "./share-doc.ts";

/** 要写入的 robots 内容；`null` = 不加（链接档与非分享入口） */
export function robotsDirective(tier: ShareTier): string | null {
  return tier === "public" ? "noindex,nofollow" : null;
}

/**
 * 幂等地把 meta 塞进 `<head>`。
 *
 * 幂等是必须的：`main.tsx` 可能在令牌换 slug、或 HMR 重跑时调用两次，
 * 重复插入多枚同名 meta 不会出错但会让"到底有几条 noindex"变得不可判断。
 */
export function applyRobotsMeta(tier: ShareTier, doc: Document = document): void {
  const content = robotsDirective(tier);
  if (content === null) return;
  const existing = doc.head.querySelector('meta[name="robots"]');
  if (existing !== null) {
    existing.setAttribute("content", content);
    return;
  }
  const meta = doc.createElement("meta");
  meta.setAttribute("name", "robots");
  meta.setAttribute("content", content);
  doc.head.appendChild(meta);
}
