import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { readDocResult, readStartMs, type DocResult } from "./doc-source.ts";
import { fetchSharedDoc, readShareToken } from "./share-doc.ts";

const container = document.getElementById("root");
if (container === null) throw new Error("index.html 缺少 #root 容器");

const root = createRoot(container);
const search = window.location.search;
const startMs = readStartMs(search);

const rawEnv = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};
const SUPABASE_URL = rawEnv["VITE_SUPABASE_URL"] ?? "";

function render(docResult: DocResult): void {
  root.render(
    <StrictMode>
      <App docResult={docResult} startMs={startMs} />
    </StrictMode>,
  );
}

// 两条入口互斥：`?doc=` 同步就有结果；`?s=` 要等一次网络往返，所以先给占位再换真内容。
// 占位不是好看：白屏期间「打不开」与「正在开」在界面上无法区分。
const token = readShareToken(search);
if (token === null) {
  render(readDocResult(search));
} else {
  root.render(
    <StrictMode>
      <div data-role="player-loading" style={{ padding: 16, fontFamily: "system-ui, sans-serif" }}>
        正在解析分享链接…
      </div>
    </StrictMode>,
  );
  void fetchSharedDoc(token, SUPABASE_URL).then((result) => {
    // ShareDocResult 与 DocResult 同构（多一个 version）：App 只吃 doc/message 两态
    render(result);
  });
}
