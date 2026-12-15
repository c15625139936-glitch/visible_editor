/**
 * T44-b 文档来源提示：来源 + 原因 + 在线态 → 一句人话 + 一句动作指引。
 *
 * 本层只做翻译，不判断真假：online 由调用方给（组件取 navigator.onLine），
 * 单测直接传参，所以「断网」分支能脱离浏览器验证。
 * 原始 code 仍由 UI 保留一行 doc-source=… reason=…，给排障与 e2e 用。
 */
import type { DocSource, DocSourceReason } from "./doc-source.ts";

export type NoticeTone = "info" | "warn" | "error";

export interface DocSourceNotice {
  readonly tone: NoticeTone;
  readonly title: string;
  readonly detail: string;
}

const OFFLINE = "设备当前已离线，";

export function describeDocSource(
  source: DocSource,
  reason: DocSourceReason,
  online = true,
): DocSourceNotice {
  if (source === "url") {
    return {
      tone: "info",
      title: "已载入分享链接里的文档",
      detail: "改动不会写回链接；要持久保存请导出，或改用云端项目。",
    };
  }
  if (source === "data") {
    return {
      tone: "info",
      title: "已载入云端文档",
      detail: "改动目前只在本次会话生效，保存链路属 T33-c 第二步。",
    };
  }
  if (source === "template") {
    return {
      tone: "info",
      title: "这份作品是从模板新建的",
      detail: "还没绑定云端项目，保存链路当前不可用；可先导出，或继续在本机编辑。",
    };
  }
  switch (reason) {
    case "bad-url-param":
      return {
        tone: "error",
        title: "链接里的文档参数读不出来",
        detail: "多半是分享链接被聊天工具截短了。请重新复制完整链接；或去掉 doc 参数，先打开示例文档。",
      };
    case "loader-failed":
      return {
        tone: "error",
        title: "云端数据模块没加载起来",
        detail: online
          ? "常见于网络抖动或发布缓存过期：先刷新一次；仍失败就清浏览器缓存重开。"
          : OFFLINE + "恢复网络后刷新即可。",
      };
    case "get-doc-failed":
      return {
        tone: "error",
        title: "云端文档没读出来",
        detail: online
          ? "可能是请求超时，也可能是 project id 不存在：确认网络通畅、project id 正确后刷新。"
          : OFFLINE + "网络恢复后刷新；离线期间的编辑不会写回云端。",
      };
    default:
      return {
        tone: "warn",
        title: "正在编辑本地示例文档",
        detail: "没传 ?doc= 也没配云端数据源，这是开发默认形态；改动只在本地。",
      };
  }
}
