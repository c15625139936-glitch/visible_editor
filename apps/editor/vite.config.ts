import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";
import { workspaceSrc } from "../../configs/vite.workspace-src.ts";

export default defineConfig({
  // T61-d：dev 时 `@repo/*` 走各包 src，不再吃上一次 build 的 dist
  // （否则「拉了新代码、只重启 vite」＝页面跑旧逻辑，T61 的 kind=undefined 就是这么来的）
  plugins: [react(), workspaceSrc(new URL("./package.json", import.meta.url))],
  server: { port: 5173, strictPort: true },
  // T17：doc-source 用动态 import() 取 data 层（T33-c D3 的按需加载）。
  // 预构建必须包含 supabase-js，否则冷启动时 Vite 在运行期才首次发现这个依赖，
  // 会触发 re-optimize + 整页 reload，把 Playwright 的首屏断言打空（T39 全体用例都会随机红）。
  optimizeDeps: {
    include: ["@supabase/supabase-js"],
  },
  test: {
    environment: "jsdom",
    globals: false,
    // 五区组装要真挂载 / 触发 DOM 事件（A4 面板→doc），必须 jsdom
    css: false,
  },
});
