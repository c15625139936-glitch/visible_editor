/**
 * e2e 的站点来源集中在这里（T16-c5）。
 *
 * 默认指向主仓的 5173/5174/5175；多 worktree 并行时用环境变量覆盖：
 *
 *   E2E_EDITOR_URL=http://localhost:5273 \
 *   E2E_PLAYER_URL=http://localhost:5274 \
 *   E2E_HARNESS_URL=http://localhost:5285 \
 *   E2E_EXTERNAL=1 CI=1 pnpm --filter @repo/e2e e2e
 *
 * `E2E_EXTERNAL=1` 不是可选项：Playwright 的 webServer 只会拉起默认端口的服务，
 * 覆盖 URL 之后它拉起来的还是 5173，健康检查永远等不到 —— 所以覆盖时必须由
 * 调用方自己先把三条服务起好，并把 webServer 整个跳过。
 */
const DEFAULT_EDITOR = "http://localhost:5173";
const DEFAULT_PLAYER = "http://localhost:5174";
const DEFAULT_HARNESS = "http://localhost:5175";

export const EDITOR_URL = process.env["E2E_EDITOR_URL"] ?? DEFAULT_EDITOR;
export const PLAYER_URL = process.env["E2E_PLAYER_URL"] ?? DEFAULT_PLAYER;
export const HARNESS_URL = process.env["E2E_HARNESS_URL"] ?? DEFAULT_HARNESS;

/** 三条 harness 页面都挂在同一个静态根下（e2e/vite.config.ts 的 fixtures 目录） */
export const FRAME_HARNESS_URL = `${HARNESS_URL}/fixtures/frame-harness.html`;
export const TIMELINE_HARNESS_URL = `${HARNESS_URL}/fixtures/timeline-harness.html`;
export const INTERACTION_HARNESS_URL = `${HARNESS_URL}/fixtures/interaction-harness.html`;

/** true = 三条服务由外部先起好，Playwright 不再自己拉（覆盖 URL 时必须开） */
export const EXTERNAL_SERVERS = process.env["E2E_EXTERNAL"] === "1";
