import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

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
  server: { port: 5175, strictPort: true },
  preview: { port: 5175, strictPort: true },
});
