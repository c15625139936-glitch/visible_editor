import { defineConfig, devices } from "@playwright/test";

import { EDITOR_URL, EXTERNAL_SERVERS, FRAME_HARNESS_URL, PLAYER_URL } from "./env.ts";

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
  /**
   * 视觉基线（T35-b）。同一台机、同一 Chromium 上重跑应逐像素相同；留 1% 吸收字体
   * 抗锯齿抖动。基线绑定本机渲染环境（字体 / DPI），换机需 --update-snapshots 重录。
   */
  expect: {
    toHaveScreenshot: { maxDiffPixelRatio: 0.001, animations: "disabled" },
  },
  use: {
    baseURL: EDITOR_URL,
    trace: "retain-on-failure",
    video: "off",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  // 覆盖 URL 时不再自己拉服务：webServer 只会起默认端口，拉起来的 5173 与覆盖后的
  // URL 对不上，健康检查永远等不到（见 env.ts 的 E2E_EXTERNAL）
  webServer: EXTERNAL_SERVERS ? [] : [
    {
      command: "pnpm --filter @repo/editor dev",
      url: EDITOR_URL,
      reuseExistingServer: !process.env["CI"],
      timeout: 120_000,
    },
    {
      command:
        "pnpm --filter @repo/e2e build:harness && pnpm --filter @repo/e2e preview:harness",
      url: FRAME_HARNESS_URL,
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
