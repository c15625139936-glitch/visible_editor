import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { readExportIntent, resolvePlayerSource } from "./doc-route.ts";
import { readDocResult, readStartMs, type DocResult } from "./doc-source.ts";
import { fetchPublicDoc, fetchSharedDoc } from "./share-doc.ts";
import { applyRobotsMeta } from "./noindex.ts";
import { startPlaySession, type PlaySession } from "./play-session.ts";
import { readStillIntent } from "./still.ts";

const container = document.getElementById("root");
if (container === null) throw new Error("index.html 缺少 #root 容器");

const root = createRoot(container);
const search = window.location.search;
/** `#doc=` 承载超长文档：fragment 不进请求行，绕开 dev server 的 16KB 请求行上限（T40-e） */
const hash = window.location.hash;
const startMs = readStartMs(search);
/** `?export=1`：从编辑器「导出视频」进来，文档就绪后自动开导一次（`EXP-08`） */
const autoExport = readExportIntent(search);
/** `?still=1`：从编辑器「导出静帧」进来，文档就绪后拍一张 PNG（`P-06`） */
const autoStill = readStillIntent(search);

const rawEnv = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};
const SUPABASE_URL = rawEnv["VITE_SUPABASE_URL"] ?? "";
/** 公开 anon key：网关校验 API key 用，不是密钥（见 share-doc.ts 的 ShareDocConfig） */
const SUPABASE_ANON_KEY = rawEnv["VITE_SUPABASE_ANON_KEY"] ?? "";

/**
 * `downloadAllowed` 由分享/公开页的解析结果带来；`?doc=` 本地预览没有服务端，
 * 一律可导（那是用户自己的机器、自己的文件，没有"作者关掉下载"这回事）。
 */
function render(docResult: DocResult, downloadAllowed = true, session?: PlaySession): void {
  root.render(
    <StrictMode>
      <App
        docResult={docResult}
        startMs={startMs}
        autoExport={autoExport}
        autoStill={autoStill}
        downloadAllowed={downloadAllowed}
        {...(session === undefined ? {} : { playSession: session })}
      />
    </StrictMode>,
  );
}

// 两条入口互斥，**裁决在 doc-route 里写死**（T36-d）：`?s=` 优先、`?doc=` 让位给撤回语义。
// `?doc=` 同步就有结果；`?s=` 要等一次网络往返，所以先给占位再换真内容——
// 占位不是好看：白屏期间「打不开」与「正在开」在界面上无法区分。
const source = resolvePlayerSource(search, hash);
if (source.kind === "doc") {
  render(readDocResult(search, hash));
} else {
  if (source.ignoredDocParam) {
    // 被忽略的参数不静默丢：URL 里明明写着 doc，却播了令牌那份，必须留一条可查的痕迹
    console.info("[player] ?s= 优先，已忽略 URL 里的 ?doc=");
  }
  root.render(
    <StrictMode>
      <div data-role="player-loading" style={{ padding: 16, fontFamily: "system-ui, sans-serif" }}>
        正在解析分享链接…
      </div>
    </StrictMode>,
  );
  const pending =
    source.kind === "share"
      ? fetchSharedDoc(source.token, { url: SUPABASE_URL, anonKey: SUPABASE_ANON_KEY })
      : fetchPublicDoc(source.slug, { url: SUPABASE_URL, anonKey: SUPABASE_ANON_KEY });
  void pending.then((result) => {
    // 公开页才加 noindex：口径只覆盖"公开页不许被收录"，见 noindex.ts 文件头
    if (result.ok) applyRobotsMeta(result.tier);
    /**
     * `P-08` 会话上报：只有解析成功才开会话（打不开的链接没有"观看"可言），
     * 且统计失败绝不影响播放——`startPlaySession` 内部吞掉所有网络错误。
     * 凭据按路由给：`?s=` 传 token、`?p=` 传 slug，服务端统一折算到 token。
     */
    const session =
      result.ok && SUPABASE_URL !== "" && SUPABASE_ANON_KEY !== ""
        ? startPlaySession({
            url: SUPABASE_URL,
            anonKey: SUPABASE_ANON_KEY,
            credential: source.kind === "share" ? { token: source.token } : { slug: source.slug },
          })
        : undefined;
    // ShareDocResult 与 DocResult 同构（多 version/tier/downloadAllowed）：App 只吃 doc/message 两态
    render(result, result.ok ? result.downloadAllowed : true, session);
  });
}
