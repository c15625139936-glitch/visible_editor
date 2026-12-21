/**
 * 播放页的入口裁决（T36-d）。
 *
 * 在此之前，`?s=` 与 `?doc=` 同现时的行为是 `main.tsx` 里 `token === null` 的求值顺序
 * "碰巧"决定的——没有任何一处写过"谁优先"。这种"碰巧对"会在下一次重构里静默翻转，
 * 所以把裁决抽成一个纯函数，并用单测钉死。
 *
 * **裁决：令牌优先，`?doc=` 让位。**
 *
 * 理由不是"令牌更新"，而是**撤回语义**：令牌可以被撤回、会过期，服务端刻意不区分
 * 「不存在 / 已撤 / 已过期」；`?doc=` 是客户端自带的快照，天生撤不回。若让 doc 优先，
 * 任何人只要在一条已撤回的分享链接后面加个 `&doc=`，链接就能重新播——撤回形同虚设。
 * 反过来，令牌优先时 `?doc=` 只是一段被忽略的垃圾参数，最坏结果是"没按他的意思播"。
 *
 * 同时把「有没有忽略 doc 参数」如实告诉调用方：静默丢弃一个用户写进 URL 的参数，
 * 排查时会变成"页面不听话"这种无法定位的现象。
 *
 * `#doc=`（T40-e）与 `?doc=` 是同一种"客户端自带快照"，因此**同样让位于令牌**：
 * 撤回语义不看参数藏在哪个容器里，只看它是不是客户端自带的。
 */
import { readDocParam } from "./doc-source.ts";
import { readPublicSlug, readShareToken } from "./share-doc.ts";

export type PlayerSource =
  | {
      readonly kind: "share";
      readonly token: string;
      /** URL 里同时带了非空 `?doc=`：已按裁决忽略，如实上报 */
      readonly ignoredDocParam: boolean;
    }
  | {
      /** 公开页（`T61`）：`?p=<slug>`，无 TTL、钉版本、带下载开关 */
      readonly kind: "public";
      readonly slug: string;
      readonly ignoredDocParam: boolean;
    }
  | { readonly kind: "doc" };

/**
 * 三入口的优先级：`?s=` > `?p=` > `?doc=` / `#doc=`。
 *
 * `?s=` 与 `?p=` 都是**服务端解析、可撤回**的入口，都压过客户端自带的快照——
 * 理由与 T36-d 同一条：撤回语义不看参数藏在哪个容器里。
 * 两者之间令牌优先，因为令牌随时可撤、有 TTL，而公开页不限期；一条同时带两者的 URL
 * 只可能是拼接产物，取更"紧"的那个，最坏结果是"没按他的意思播"，而不是"撤了还能播"。
 */
export function resolvePlayerSource(search: string, hash = ""): PlayerSource {
  const ignoredDocParam = readDocParam(search, hash) !== "";
  // 复用 readShareToken：空白 `?s=` 当没写（判定与令牌长度校验只能有一套）
  const token = readShareToken(search);
  if (token !== null) return { kind: "share", token, ignoredDocParam };
  const slug = readPublicSlug(search);
  if (slug !== null) return { kind: "public", slug, ignoredDocParam };
  return { kind: "doc" };
}

/**
 * 是否"打开就开导"（`EXP-08`）。
 *
 * **只认 `export=1`**：`export=true` / `export=0` / `export=` 一律当没写。
 * 理由：这个参数会让页面一打开就下载文件，不是纯展示开关；模糊匹配（`parseBoolean`
 * 那类）会把 `export=0` 也当开——用户写 0 的意思显然是"别导"。
 *
 * 也只从 query 读，不从 `#doc=` 那半边读：URL fragment 本来是给超长 doc 用的，
 * 把行为开关也塞进去，会让"链接太长"和"会不会自动导出"两件事纠缠在一起。
 */
export function readExportIntent(search: string): boolean {
  return (new URLSearchParams(search).get("export") ?? "") === "1";
}
