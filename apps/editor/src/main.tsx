import { createRoot } from "react-dom/client";
// 令牌必须加载：Viewport / 面板的配色只引用 var(--color-*)，不引 tokens.css 会退化
import "@repo/ui/tokens.css";
import type { DataApi } from "@repo/data";
import { App } from "./App.tsx";
import { loadEditorDoc, type DocReader } from "./doc-source.ts";
import type { SaveTarget } from "./save-session.ts";

const rawEnv = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};
const ENV_URL = rawEnv["VITE_SUPABASE_URL"];
const ENV_KEY = rawEnv["VITE_SUPABASE_ANON_KEY"];

/** 真实 data 层只在需要时才加载：`@repo/data` 传递依赖 supabase-js，静态引入会顶高首包（D3） */
async function buildApi(url: string, key: string): Promise<DataApi> {
  const [data, supabase] = await Promise.all([
    import("@repo/data"),
    import("@supabase/supabase-js"),
  ]);
  return data.createDataApi({ client: supabase.createClient(url, key), now: () => Date.now() });
}

void loadEditorDoc({
  search: window.location.search,
  env: { url: ENV_URL, key: ENV_KEY },
  loadReader: (url, key): Promise<DocReader> => buildApi(url, key),
}).then(async (loaded) => {
  let saveTarget: SaveTarget | undefined;
  const hasEnv = ENV_URL !== undefined && ENV_URL !== "" && ENV_KEY !== undefined && ENV_KEY !== "";
  if (loaded.source === "data" && hasEnv) {
    const api = await buildApi(ENV_URL as string, ENV_KEY as string);
    saveTarget = {
      api: {
        getDoc: (pid) => api.getDoc(pid),
        saveDoc: (pid, doc, expectedVersion) => api.saveDoc(pid, doc, expectedVersion),
      },
      projectId: loaded.projectId,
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
