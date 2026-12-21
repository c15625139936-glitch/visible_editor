/**
 * 编辑器 →「导出视频 / 导出静帧」链接（`EXP-08` / `P-06`）。
 *
 * 导出本身住在播放页（视频要真 canvas + MediaRecorder，静帧要离屏光栅化；编辑器不该把
 * 渲染流水线再装一份）。所以这里只做一件事：**把"用哪份文档、到播放页做什么"编进 URL**。
 *
 * 四条口径：
 * 1. 有活令牌走 `?s=`（撤得回、可分享），没有才退回 `?doc=`（自带快照，不可撤回）；
 * 2. 视频追加 `&export=1`、静帧追加 `&still=1`。**只认等于 `1`**——`export=true`、`still=0`
 *    一律当没写，免得多一个"看起来像开了"的参数；
 * 3. 本地 `?doc=` 有硬上限：Node dev server 请求行 16KB，实测 44804 字符回 `431`。
 *    超大作品**不截断、不静默降级**，直接拒绝并让人先分享——截断会导出一个残缺视频，
 *    比导不出来更坏；
 * 4. 两种导出共用同一条链接形状，只是参数名不同。分开写两份的后果是"静帧能走令牌、
 *    视频走不了"这类不对称，所以下面只有一个 `planPlayerLink`。
 */

/** 播放页认的开关：存在且等于 `1` 才自动开始导出 */
export const EXPORT_PARAM = "export";
export const EXPORT_PARAM_ON = "1";
/** 同上，静帧一档（`P-06`） */
export const STILL_PARAM = "still";
export const STILL_PARAM_ON = "1";

/**
 * `?doc=` 的长度上限。留 2% 余量给 `&export=1` 与协议头：
 * 实测 44804 字符回 431，取 44000 作硬线（再长的作品本来也不该走 URL）。
 */
export const LOCAL_DOC_PARAM_MAX = 44000;

export type ExportSource =
  | { readonly kind: "share"; readonly token: string }
  | { readonly kind: "local"; readonly docParam: string };

export type ExportPlan =
  | { readonly ok: true; readonly url: string }
  | { readonly ok: false; readonly reason: string };

function trimSlash(base: string): string {
  return base.replace(/\/+$/, "");
}

/**
 * 生成播放页的一条"到了就自动做某事"的链接。失败时给**人能照做的下一步**，不是错误码：
 * 「作品太大装不下」后面必须跟着"先分享"这条出路。
 */
function planPlayerLink(
  playerBase: string,
  source: ExportSource,
  param: string,
  on: string,
): ExportPlan {
  if (source.kind === "share") {
    if (source.token.trim() === "") return { ok: false, reason: "令牌是空的：先重新生成分享链接" };
    return {
      ok: true,
      url: `${trimSlash(playerBase)}/?s=${encodeURIComponent(source.token)}&${param}=${on}`,
    };
  }
  if (source.docParam === "") return { ok: false, reason: "文档快照是空的：没有可导出的内容" };
  if (source.docParam.length > LOCAL_DOC_PARAM_MAX) {
    return {
      ok: false,
      reason: `作品太大装不下（快照 ${String(source.docParam.length)} 字符，上限 ${String(LOCAL_DOC_PARAM_MAX)}）：先分享再导出`,
    };
  }
  return {
    ok: true,
    url: `${trimSlash(playerBase)}/?doc=${source.docParam}&${param}=${on}`,
  };
}

/** 导出视频：`?s=|?doc= … &export=1` */
export function planExportLink(playerBase: string, source: ExportSource): ExportPlan {
  return planPlayerLink(playerBase, source, EXPORT_PARAM, EXPORT_PARAM_ON);
}

/** 导出静帧：`?s=|?doc= … &still=1`（`P-06`，产物是当前场景的 PNG） */
export function planStillLink(playerBase: string, source: ExportSource): ExportPlan {
  return planPlayerLink(playerBase, source, STILL_PARAM, STILL_PARAM_ON);
}
