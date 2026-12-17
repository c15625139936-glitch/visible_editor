import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { readExportIntent, resolvePlayerSource } from "./doc-route.ts";
import { readDocResult, readStartMs, type DocResult } from "./doc-source.ts";
import { fetchSharedDoc } from "./share-doc.ts";

const container = document.getElementById("root");
if (container === null) throw new Error("index.html 缺少 #root 容器");

const root = createRoot(container);
const search = window.location.search;
/** `#doc=` 承载超长文档：fragment 不进请求行，绕开 dev server 的 16KB 请求行上限（T40-e） */
const hash = window.location.hash;
const startMs = readStartMs(search);
/** `?export=1`：从编辑器「导出视频」进来，文档就绪后自动开导一次（`EXP-08`） */
const autoExport = readExportIntent(search);

const rawEnv = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};
const SUPABASE_URL = rawEnv["VITE_SUPABASE_URL"] ?? "";
/** 公开 anon key：网关校验 API key 用，不是密钥（见 share-doc.ts 的 ShareDocConfig） */
const SUPABASE_ANON_KEY = rawEnv["VITE_SUPABASE_ANON_KEY"] ?? "";

function render(docResult: DocResult): void {
  root.render(
    <StrictMode>
      <App docResult={docResult} startMs={startMs} autoExport={autoExport} />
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
  void fetchSharedDoc(source.token, { url: SUPABASE_URL, anonKey: SUPABASE_ANON_KEY }).then((result) => {
    // ShareDocResult 与 DocResult 同构（多一个 version）：App 只吃 doc/message 两态
    render(result);
  });
}
