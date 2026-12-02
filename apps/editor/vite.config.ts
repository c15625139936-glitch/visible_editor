import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  server: { port: 5173, strictPort: true },
  test: {
    environment: "jsdom",
    globals: false,
    // 五区组装要真挂载 / 触发 DOM 事件（A4 面板→doc），必须 jsdom
    css: false,
  },
});
