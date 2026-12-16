#!/usr/bin/env node
/**
 * e2e 全量跑一条命令（T45-c）。
 *
 * 为什么需要它：`E2E_EXTERNAL=1` 只跳过 webServer，**不覆盖地址**（`e2e/env.ts` 默认
 * 5173/5174/5175）。副本仓用 5273/5274 时忘了传 `E2E_EDITOR_URL`，playwright 会拿
 * 默认端口去撞「另一个栈」，报出来的红全是假的（第三十五、三十六刀各踩一次）。
 * 更隐形的坑：端口通了、进程也在，但缺 `VITE_SUPABASE_*`（vite 只在启动时读 `.env*`），
 * 页面 200 而 `?s=` 走不通 —— **状态码不等于就绪**。
 *
 * 这个脚本干三件事，全部为了「让假绿无处可藏」：
 * ① 先打印它实际要用的三个地址（来源逐个标出来），不让人猜；
 * ② 前置探针：三个地址各 GET 一次，不是 200 就立刻停（不跑 53 条用例去等一句 ECONNREFUSED）；
 * ③ 跑 playwright 时显式注入 `E2E_EXTERNAL=1` 与三个地址，并把余下参数原样透传
 *    （`pnpm --filter @repo/e2e e2e:full t40-frame-budget` 就等于只跑那一份）。
 *
 * 退出码：0 = playwright 全绿；1 = 有红；2 = 前置没就绪（一条用例都没跑）。
 */
import { spawnSync } from "node:child_process";

const DEFAULTS = {
  editor: "http://localhost:5173",
  player: "http://localhost:5174",
  harness: "http://localhost:5175",
};

const resolved = Object.fromEntries(
  Object.entries(DEFAULTS).map(([key, fallback]) => {
    const envKey = `E2E_${key.toUpperCase()}_URL`;
    const value = process.env[envKey];
    return [key, { url: value ?? fallback, source: value ? envKey : "default" }];
  }),
);

const lines = Object.entries(resolved).map(
  ([key, { url, source }]) => `[e2e:full] ${key.padEnd(7)} ${url}  (${source})`,
);
console.log(lines.join("\n"));

const targets = [
  ["editor", `${resolved.editor.url}/`],
  ["player", `${resolved.player.url}/`],
  ["harness", `${resolved.harness.url}/fixtures/frame-harness.html`],
];

async function probe(url) {
  try {
    const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(5_000) });
    return response.status;
  } catch (error) {
    return `err:${error instanceof Error ? error.message : String(error)}`;
  }
}

let unreachable = 0;
for (const [name, url] of targets) {
  const status = await probe(url);
  const ok = status === 200;
  if (!ok) unreachable += 1;
  console.log(`[e2e:full] probe ${name.padEnd(7)} ${String(status)} ${ok ? "ok" : "✘"}`);
}

if (unreachable > 0) {
  console.error(
    "[e2e:full] 前置未就绪，一条用例都不会跑。先起服务，或显式传地址：\n" +
      "  E2E_EXTERNAL=1 E2E_EDITOR_URL=http://localhost:5273 E2E_PLAYER_URL=http://localhost:5274 \\\n" +
      "    pnpm --filter @repo/e2e e2e:full\n" +
      "注意：探针 200 只说明进程在听，不说明它拿着对的钥匙（播放页缺 VITE_SUPABASE_* 时 ?s= 仍会红）。",
  );
  process.exit(2);
}

const result = spawnSync("pnpm", ["exec", "playwright", "test", ...process.argv.slice(2)], {
  stdio: "inherit",
  env: {
    ...process.env,
    E2E_EXTERNAL: "1",
    E2E_EDITOR_URL: resolved.editor.url,
    E2E_PLAYER_URL: resolved.player.url,
    E2E_HARNESS_URL: resolved.harness.url,
  },
});

process.exit(result.status ?? 1);
