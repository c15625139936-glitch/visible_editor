import { createRoot } from "react-dom/client";
// 令牌必须加载：Viewport / 面板的配色只引用 var(--color-*)，
// 不引 tokens.css 会退化成浏览器默认色（editor-ui 视口注释里点过这个坑）。
import "@repo/ui/tokens.css";
import { App } from "./App.tsx";
import { loadEditorDoc, type DocReader } from "./doc-source.ts";

/** 真实 data 层只在需要时才加载：`@repo/data` 传递依赖 supabase-js，静态引入会顶高首包（D3） */
const loadReader = async (url: string, key: string): Promise<DocReader> => {
  const [data, supabase] = await Promise.all([
    import("@repo/data"),
    import("@supabase/supabase-js"),
  ]);
  const api = data.createDataApi({ client: supabase.createClient(url, key), now: () => Date.now() });
  return api;
};

const rawEnv = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};

void loadEditorDoc({
  search: window.location.search,
  env: { url: rawEnv["VITE_SUPABASE_URL"], key: rawEnv["VITE_SUPABASE_ANON_KEY"] },
  loadReader,
}).then((loaded) => {
  createRoot(document.getElementById("root")!).render(
    <App initialDoc={loaded.doc} docSource={loaded.source} docReason={loaded.reason} />,
  );
});
