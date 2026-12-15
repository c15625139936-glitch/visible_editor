import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

// harness 端口默认仍是 5175；多 worktree 并行时用 E2E_HARNESS_PORT 换端口，
// 否则两边的 preview --strictPort 会直接抢端口报错（见 env.ts 的 E2E_EXTERNAL）
const HARNESS_PORT = Number(process.env["E2E_HARNESS_PORT"] ?? 5175);

export default defineConfig({
  root: ".",
  build: {
    outDir: "harness-dist",
    emptyOutDir: true,
    rollupOptions: {
      input: {
        harness: fileURLToPath(new URL("./fixtures/frame-harness.html", import.meta.url)),
        timeline: fileURLToPath(new URL("./fixtures/timeline-harness.html", import.meta.url)),
        interaction: fileURLToPath(new URL("./fixtures/interaction-harness.html", import.meta.url)),
      },
    },
  },
  server: { port: HARNESS_PORT, strictPort: true },
  preview: { port: HARNESS_PORT, strictPort: true },
});
