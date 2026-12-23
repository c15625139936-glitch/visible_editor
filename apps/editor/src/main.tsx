// T07：令牌表与 range 外观必须由宿主加载。组件里的 var(--space-*) 一直存在，
// 但此前没有宿主 import 它 —— 那些变量在运行时全是空值；面板配色只引用 var(--color-*)。
// 只用一句 import：重复 import 同一份 css 不会重复注入，但会让「谁负责加载」看起来有两处。
import "@repo/ui/tokens.css";
import "@repo/ui/range.css";
import { applyTheme } from "@repo/ui";
import { createRoot } from "react-dom/client";
import type { DataApi } from "@repo/data";
import { assetThumbUrlFromPublic } from "@repo/data";
import { readStoredTheme } from "./theme-pref.ts";

// 落盘主题必须在 createRoot 之前：否则首帧是亮色、第二帧才变暗，切换像是「跳了一下」
applyTheme(readStoredTheme(window.localStorage));
import { App } from "./App.tsx";
import { loadEditorDoc, type DocReader } from "./doc-source.ts";
import type { SaveTarget } from "./save-session.ts";
import { uploadAsset } from "./asset-upload.ts";
import { readPlayStats } from "./play-stats.ts";

const rawEnv = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};
const ENV_URL = rawEnv["VITE_SUPABASE_URL"];
const ENV_KEY = rawEnv["VITE_SUPABASE_ANON_KEY"];
const ENV_TOKEN = rawEnv["VITE_SUPABASE_ACCESS_TOKEN"];

/** 真实 data 层只在需要时才加载：`@repo/data` 传递依赖 supabase-js，静态引入会顶高首包（D3） */
async function buildApi(url: string, key: string, token?: string): Promise<DataApi> {
  const [data, supabase] = await Promise.all([
    import("@repo/data"),
    import("@supabase/supabase-js"),
  ]);
  const client = supabase.createClient(
    url,
    key,
    token === undefined || token === ""
      ? {}
      : { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false } },
  );
  return data.createDataApi({ client, now: () => Date.now() });
}

void loadEditorDoc({
  search: window.location.search,
  env: { url: ENV_URL, key: ENV_KEY },
  loadReader: (url, key): Promise<DocReader> => buildApi(url, key, ENV_TOKEN),
}).then(async (loaded) => {
  let saveTarget: SaveTarget | undefined;
  const hasEnv = ENV_URL !== undefined && ENV_URL !== "" && ENV_KEY !== undefined && ENV_KEY !== "";
  if (loaded.source === "data" && hasEnv) {
    const api = await buildApi(ENV_URL as string, ENV_KEY as string, ENV_TOKEN);
    saveTarget = {
      api: {
        getDoc: (pid) => api.getDoc(pid),
        saveDoc: (pid, doc, expectedVersion) => api.saveDoc(pid, doc, expectedVersion),
      },
      projectId: loaded.projectId,
      // T41-b：历史入口与回滚都走 data 层现成的两个方法，不在 app 里另抄一份逻辑。
      versions: {
        list: (pid, limit) => api.listDocVersions(pid, limit),
        restore: (pid, targetVersion, expectedVersion) =>
          api.restoreDocVersion(pid, targetVersion, expectedVersion),
      },
      // T42-b：回收站三个动作同样直连 data 层，app 里不重写清理/恢复判定。
      trash: {
        list: () => api.listTrashedProjects(),
        restore: (pid) => api.restoreProject(pid),
        remove: (pid) => api.deleteProject(pid),
      },
      // T36-c：分享令牌。docVersion 由 provider 从会话基线填，main 只做方法名映射。
      // CAN-01b：素材库。publicUrl 给的是长期地址（迁移 0008 把 assets 桶转 public 之后才有意义）；
      // 这里不提供签名 URL 的原因是它五分钟过期，写进 doc 的作品之后会静默。
      assets: {
        list: (pid) => api.listAssets(pid),
        publicUrl: (assetId) => api.getPublicAssetUrl(assetId),
        // T38-a：缩略图地址由原图的 public URL 推出（同目录 + 固定文件名），不额外查库
        thumbUrl: async (assetId) => {
          const res = await api.getPublicAssetUrl(assetId);
          if (!res.ok) return res;
          return { ok: true as const, data: { url: assetThumbUrlFromPublic(res.data.url) } };
        },
        remove: (assetId) => api.deleteAsset(assetId),
        // AST-02：三段顺序在 asset-upload.ts（begin → 直传 → commit），main 只把
        // 「begin/commit 走 data 层」「直传走 fetch PUT」这两件事接上，不在这里重写顺序。
        upload: (file) =>
          uploadAsset(file, {
            begin: (input) =>
              api.beginAssetUpload({
                projectId: loaded.projectId,
                fileName: input.fileName,
                mimeType: input.mimeType,
                byteSize: input.byteSize,
              }),
            commit: (assetId, meta) => api.commitAssetUpload(assetId, meta),
            // 缩略图落在 <projectId>/<assetId>/thumb.webp：路径由 data 层的 assetThumbPath 决定，
            // 这里只把「本地生成的 Blob」交出去。失败不阻断（asset-upload.ts 里已判）
            putThumb: (assetId, blob) =>
              api.uploadAssetThumb({ projectId: loaded.projectId, assetId, blob }).then((res) => ({
                ok: res.ok,
                ...(res.ok ? {} : { status: 0 }),
              })),
            putFile: async (url, f) => {
              // 签名上传地址自带令牌，只需要 content-type；不要额外加 Authorization，
              // 否则会被当成另一套凭据覆盖掉 URL 里的签名
              const res = await fetch(url, { method: "PUT", body: f, headers: { "content-type": f.type } });
              return res.ok ? { ok: true } : { ok: false, status: res.status };
            },
          }),
      },
      share: {
        create: (pid, draft) =>
          api.createShareToken({
            projectId: pid,
            docVersion: draft.docVersion,
            expiresAtMs: draft.expiresAtMs,
            kind: draft.kind,
            slug: draft.slug,
            downloadAllowed: draft.downloadAllowed,
          }),
        list: (pid, limit) => api.listShareTokens(pid, limit),
        revoke: (token) => api.revokeShareToken(token),
        // P-08：统计走独立 Edge Function（会话表对 anon/authenticated 零策略），
        // 所以这里直接调一个 fetch 封装的读口，不经 DataApi
        stats: (token, days) =>
          readPlayStats(
            { url: ENV_URL as string, anonKey: ENV_KEY as string, accessToken: ENV_TOKEN },
            token,
            { days },
          ),
      },
    };
  }

  createRoot(document.getElementById("root")!).render(
    <App
      initialDoc={loaded.doc}
      docSource={loaded.source}
      docReason={loaded.reason}
      saveTarget={saveTarget}
    />,
  );
});
