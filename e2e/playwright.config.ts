import { defineConfig, devices } from "@playwright/test";

const EDITOR_URL = "http://localhost:5173";

/**
 * T17 只配 editor 一条 webServer：首期验收是「一条冒烟用例跑通」。
 * player 5174 与 frame-harness 的静态根 5175 由 T39 追加，
 * 现在一起拉起来的话，一旦红就分不清是配置错还是端口撞。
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
  webServer: {
    command: "pnpm --filter @repo/editor dev",
    url: EDITOR_URL,
    reuseExistingServer: !process.env["CI"],
    timeout: 120_000,
  },
});
