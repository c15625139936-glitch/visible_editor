/**
 * 播放页地址（T56）。
 *
 * 一期把编辑器和播放页拆成两个 dev server 跑，编辑器里"复制本地预览链接 / 生成分享链接 /
 * 导出视频"三处都要拼播放页 URL。原先这里写死 `http://localhost:5174`，问题是**端口
 * 不是固定的**：主仓默认 5173/5174，而并行 worktree 与 e2e 用 5273/5274，写死之后
 * 复制出来的链接指向一个没人监听的端口，用户看到的是"打不开"，而不是"端口不对"。
 *
 * 所以改成可覆盖：`VITE_PLAYER_BASE`（dev 用 `.env.local`，CI/并行用命令行变量），
 * 没给就回落到旧默认值——**默认行为不变**，老用例、老手册里的 5174 依然成立。
 */
export const DEFAULT_PLAYER_BASE = "http://localhost:5174";

/** 纯函数，便于单测：环境变量给了就用它（去掉尾部斜杠），没给/空串回落到默认端口 */
export function resolvePlayerBase(env: Record<string, string | undefined>): string {
  const raw = (env["VITE_PLAYER_BASE"] ?? "").trim();
  if (raw === "") return DEFAULT_PLAYER_BASE;
  // 拼 URL 时都按 `${base}/?...` 用，所以尾巴上的斜杠要去掉，否则会出现 `//?doc=`
  return raw.replace(/\/+$/u, "");
}

const rawEnv = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};

/** 编辑器进程内的播放页基址；部署时用 `VITE_PLAYER_BASE` 指到正式域名 */
export const PLAYER_BASE = resolvePlayerBase(rawEnv);
