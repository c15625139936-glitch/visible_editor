/**
 * e2e 侧的真栈环境（T45-b）。
 *
 * 为什么需要这一层：`t36d-share-flow` 要 service role 直插库，而 service role 绝不能出现在
 * `apps/editor/.env.local`——那份是打进浏览器的。于是跑 e2e 时总有人得把
 * `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` 塞进 `process.env`。以前靠调用方手拼，
 * 忘了就**静默 skip 三条用例**（在 T45 的读数里表现为"3 skipped"，看着像环境没起，
 * 实际是钥匙没递进去）。
 *
 * 取值顺序固定三段，先命中先停：
 *   ① `process.env`：CI 或显式 export，优先级最高；
 *   ② `e2e/.env.local`：本机便利，gitignore；由 `npx supabase status -o env` 一次性生成；
 *   ③ 都没有 → 返回空值，由调用方判 `missingEnv` 后显式 skip，并在 reason 里点名"钥匙放哪儿"。
 *
 * **不在这里 shell 出去跑 `npx supabase status`**：在测试进程里起子进程会让首次启动慢 5–10 秒，
 * 失败原因还会混成"命令没跑起来"（第三十六刀已经踩过两次：`pnpm exec vite`、`--strictPort`）。
 * 取钥匙是**一次性准备**，不该混进每次运行。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export interface StackEnv {
  readonly url: string;
  readonly serviceRole: string;
  /** 钥匙从哪来：环境变量 / 本地文件 / 都没有 */
  readonly source: "env" | "file" | "none";
  /** 本地文件路径，供 skip reason 与排查提示使用 */
  readonly filePath: string;
}

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const STACK_ENV_PATH = path.resolve(HERE, ".env.local");

function parseEnvFile(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const hit = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/u);
    if (hit === null) continue;
    const key = hit[1];
    if (key === undefined) continue;
    out[key] = (hit[2] ?? "").trim().replace(/^["']|["']$/gu, "");
  }
  return out;
}

export function readStackEnv(): StackEnv {
  const envUrl = (process.env["SUPABASE_URL"] ?? "").trim();
  const envRole = (process.env["SUPABASE_SERVICE_ROLE_KEY"] ?? "").trim();
  if (envUrl !== "" && envRole !== "") {
    return { url: envUrl, serviceRole: envRole, source: "env", filePath: STACK_ENV_PATH };
  }

  if (fs.existsSync(STACK_ENV_PATH)) {
    const file = parseEnvFile(fs.readFileSync(STACK_ENV_PATH, "utf8"));
    const fileUrl = (file["SUPABASE_URL"] ?? "").trim();
    const fileRole = (file["SUPABASE_SERVICE_ROLE_KEY"] ?? "").trim();
    // 环境变量可以只补缺的那一半（例如只 export 了 URL，role 从文件读）
    const url = envUrl !== "" ? envUrl : fileUrl;
    const serviceRole = envRole !== "" ? envRole : fileRole;
    if (url !== "" && serviceRole !== "") {
      return { url, serviceRole, source: "file", filePath: STACK_ENV_PATH };
    }
    return { url, serviceRole, source: "none", filePath: STACK_ENV_PATH };
  }

  return { url: envUrl, serviceRole: envRole, source: "none", filePath: STACK_ENV_PATH };
}
