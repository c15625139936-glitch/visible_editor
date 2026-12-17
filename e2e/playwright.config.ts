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
   * 视觉基线（T35-b）。同一台机、同一 Chromium 上重跑应逐像素相同；留一点余量吸收
   * 字体抗锯齿抖动。基线绑定本机渲染环境（字体 / DPI），换机需 --update-snapshots 重录。
   *
   * **阈值从 0.001 收到 0.0002（`VIS-01`，第四十八刀）**，起因是一次真实漏网：
   * 第四十六刀给右栏加了一个 `padding:2px 8px` 的「锁定」按钮，`1280×720` 的
   * `0.001` = **921 像素**，而那个按钮的墨迹只有三四百像素 —— 于是断言判"通过"、
   * `--update-snapshots=changed` 也就不重写，仓里的基线**静默停在改动之前**，
   * 等到下一处改动叠上来才莫名其妙地红。
   *
   * `0.0002` = 184 像素：仍能把抗锯齿的散点噪声吃掉（实测重跑逐像素相同），
   * 但"看得见的新控件"（几百像素量级）再也逃不掉。再往下收没有收益：
   * 噪声不是均布的，收到 0 会把一次字体回退变成几十个假红。
   *
   * 配套刀规：凡改动右栏 / 左栏 / 底栏，一律 `--update-snapshots=all` 重录三张，
   * 用 `git status` 判断"哪几张该变"，别靠推理——遮罩后面的像素照样会变
   * （模板模态下的右栏差异实测 +972 字节，同样小于旧阈值）。
   */
  expect: {
    toHaveScreenshot: { maxDiffPixelRatio: 0.0002, animations: "disabled" },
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
