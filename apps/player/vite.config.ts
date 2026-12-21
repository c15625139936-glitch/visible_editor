import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { workspaceSrc } from "../../configs/vite.workspace-src.ts";

export default defineConfig({
  // T61-d：同 editor，dev 直连各包 src（生产仍用 dist）
  plugins: [react(), workspaceSrc(new URL("./package.json", import.meta.url))],
  server: { port: 5174, strictPort: true },
  test: { environment: "node", globals: false },
});
