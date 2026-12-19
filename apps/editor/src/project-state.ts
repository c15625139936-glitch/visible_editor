/**
 * T47：项目连接态。
 *
 * 为什么需要这一层：没有项目上下文时，顶栏的「素材库」「历史」「回收站」是**不渲染**的
 * （`app-provider` 里对应 source 为 null，`TopBar` 就不画那个按钮）。这一条对实现是对的、
 * 对人是错的——用户看到的是"按钮凭空少了"，第一反应会怀疑版本不对或端口跑错
 * （真实发生过：在 5273 打开裸 URL，找不到素材库，去怀疑 5274）。
 *
 * 所以这里把"为什么没有那些按钮"翻成一个显式状态，顶栏常驻一个「未连接项目」入口。
 *
 * 判定顺序是刻意的：先看 URL 有没有 `?project=`，再看 reason。
 * 因为 `doc-source.ts` 在没有 project 参数时会把 projectId 退回字面量 `"demo"`，
 * 于是 `getDoc("demo")` 必然失败、reason 变成 `get-doc-failed`——**"没给 id"被伪装成"读失败"**。
 * 只有先判 `hasProjectParam`，才能把这两件事分开说。
 */
import type { DocSource, DocSourceReason } from "./doc-source.ts";

export type ProjectStateKind =
  | "connected"
  /** 地址里没有 ?project=（或为空）——本次踩坑就是这一条 */
  | "no-project-param"
  /** 有 id 但数据层的三个环境变量没配齐 */
  | "no-env"
  /** 有 id、有 env，但文档没读出来（不存在 / 无权限 / 后端没起 / 超时） */
  | "read-failed"
  /** 文档来自分享链接 ?doc=，只读快照，本来就不落盘 */
  | "local-doc"
  /** 从模板新建，还没绑定项目 */
  | "template-doc";

export interface ProjectState {
  readonly kind: ProjectStateKind;
  /** true 时顶栏不出现入口（已连接就是常态，不该常驻一个"一切正常"的按钮） */
  readonly connected: boolean;
  /** 入口按钮上的字 */
  readonly label: string;
  /** 一句人话：现在是什么状况 */
  readonly detail: string;
  /** 一句动作指引：照着做能修好 */
  readonly fix: string;
  /** 排障用原始码，与 `doc-source` 提示条同一口径 */
  readonly code: string;
}

export interface ProjectStateInput {
  readonly source: DocSource;
  readonly reason: DocSourceReason;
  /** 地址里到底有没有一个非空的 project 参数（`?project=` 空串按"没有"算） */
  readonly hasProjectParam: boolean;
  /** 设备在线态；只影响 read-failed 那句话的措辞 */
  readonly online?: boolean | undefined;
}

/** 示例项目 id：种子脚本建的那一条，写进指引里比"<项目 id>"好照做 */
export const EXAMPLE_PROJECT_ID = "aaaaaaaa-0000-0000-0000-000000000001";

export function projectStateOf(input: ProjectStateInput): ProjectState {
  const code = `doc-source=${input.source} reason=${input.reason}`;

  if (input.source === "data") {
    return {
      kind: "connected",
      connected: true,
      label: "已连接项目",
      detail: "文档来自云端项目：保存、历史、回收站、素材库都可用。",
      fix: "",
      code,
    };
  }

  if (input.source === "url") {
    return {
      kind: "local-doc",
      connected: false,
      label: "未连接项目",
      detail: "这份文档来自链接里的 ?doc= 参数，是只读快照：改动不落盘，也没有素材库。",
      fix: "要保存并管理素材，改用 ?project=<项目 id> 打开云端项目。",
      code,
    };
  }

  if (input.source === "template") {
    return {
      kind: "template-doc",
      connected: false,
      label: "未连接项目",
      detail: "这份作品是刚从模板新建的，还没绑定云端项目，保存与素材库暂不可用。",
      fix: `先导出留底，或在 ?project=${EXAMPLE_PROJECT_ID} 下新建。`,
      code,
    };
  }

  /*
   * `?doc=` 坏了必须排在"没给 project"前面：分享链接通常两个参数一个都没有，
   * 先判 project 会把"链接被截短"说成"你没给项目 id"，指错方向。
   */
  if (input.reason === "bad-url-param") {
    return {
      kind: "read-failed",
      connected: false,
      label: "链接参数读不出",
      detail: "?doc= 参数解不开，多半是分享链接被聊天工具截短了。",
      fix: "重新复制完整链接；或去掉 doc 参数，改用 ?project=<项目 id> 打开。",
      code,
    };
  }

  if (!input.hasProjectParam) {
    return {
      kind: "no-project-param",
      connected: false,
      label: "未连接项目",
      detail:
        "地址里没有 ?project=，编辑器退回本地示例文档——素材库、历史、回收站、保存都不会出现，因为它们都需要一个项目。",
      fix: `在地址后补 ?project=${EXAMPLE_PROJECT_ID} 再回车（换成你自己的项目 id 同理）。`,
      code,
    };
  }

  if (input.reason === "no-env") {
    return {
      kind: "no-env",
      connected: false,
      label: "未连接项目",
      detail: "地址里带了 project id，但没读到 VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY，数据层没起来。",
      fix: "在 apps/editor/.env.local 填好这两项（要写云端还需 VITE_SUPABASE_ACCESS_TOKEN），重启 dev server 再看。",
      code,
    };
  }

  return {
    kind: "read-failed",
    connected: false,
    label: "未连接项目",
    detail:
      input.online === false
        ? "设备离线，云端文档读不到；离线期间的编辑不会写回云端。"
        : "带了 project id 但文档没读出来：id 不存在、无权限，或后端没起（读取上限 2 秒，超时也走这条）。",
    fix: `核对 project id 是有效 uuid（示例 ${EXAMPLE_PROJECT_ID}）、本地 supabase 栈在跑，然后刷新。`,
    code,
  };
}
