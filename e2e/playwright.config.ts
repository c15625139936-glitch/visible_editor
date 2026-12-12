import { defineConfig, devices } from "@playwright/test";

const EDITOR_URL = "http://localhost:5173";
const HARNESS_URL = "http://localhost:5175/fixtures/frame-harness.html";
const PLAYER_URL = "http://localhost:5174";

/**
 * T17 时只配 editor 一条 webServer；T39 追加 frame-harness 5175
 * （vite build + preview 的静态根，见 e2e/vite.config.ts）。
 * player 5174 仍不拉起：现有用例没有播放页断言，多起一条只会拖慢失败定位。
 */
export default defineConfig({
  testDir: ".",
  testMatch: /.*\.spec\.ts$/,
  fullyParallel: false,
  forbidOnly: Boolean(process.env["CI"]),
  retries: process.env["CI"] ? 1 : 0,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: EDITOR_URL,
    trace: "retain-on-failure",
    video: "off",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      command: "pnpm --filter @repo/editor dev",
      url: EDITOR_URL,
      reuseExistingServer: !process.env["CI"],
      timeout: 120_000,
    },
    {
      command:
        "pnpm --filter @repo/e2e build:harness && pnpm --filter @repo/e2e preview:harness",
      url: HARNESS_URL,
      reuseExistingServer: !process.env["CI"],
      timeout: 120_000,
    },
    {
      command: "pnpm --filter @repo/player dev",
      url: PLAYER_URL,
      reuseExistingServer: !process.env["CI"],
      timeout: 120_000,
    },
  ],
});
