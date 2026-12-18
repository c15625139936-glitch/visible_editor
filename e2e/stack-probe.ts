/**
 * 本地 Supabase 栈的**活体探针**（`T39-e`）。
 *
 * 起因是一次真实假红：为了让 t40 跑准，我把 Docker 关掉了，于是 `PRJ-07` 在 69ms 就红。
 * 而那条 spec 的跳过条件是 `test.skip(!READY)`，`READY` 只看 `apps/editor/.env.local`
 * 里**有没有写**那三行——文件在、栈没起，条件成立，测试照跑，第一条 REST 请求打不通，
 * `expect(status).toBe(200)` 直接失败。**"配了但没起"被伪装成了代码回归。**
 *
 * 这里的判据倒过来：**先探活，再决定跑不跑**。而且不止回答"通不通"，还要回答
 * "通到哪一步坏了"，因为三种坏法的修法完全不同：
 *
 * | 观察 | 结论 | 修法 |
 * |---|---|---|
 * | 连不上（fetch 抛错 / 超时） | 栈没起 | `npx --yes supabase start` |
 * | 401 / 403 | 栈起了，钥匙不对 | 重新生成 `apps/editor/.env.local` |
 * | 404 | 栈起了，但没有 docs 表 | `npx --yes supabase db reset` |
 *
 * 探的是 `docs?select=version&limit=1` 而不是根路径：根路径 404/401 都可能，
 * 只有真表能证明"迁移跑过"。`limit=1` 是为了不吃整表。
 */

export type StackState = "ready" | "down" | "key-mismatch" | "schema-missing" | "error";

export interface StackProbe {
  readonly state: StackState;
  /** 给人看的结论 + 下一步命令；`ready` 时是空串 */
  readonly note: string;
}

/** HTTP 状态 → 结论。抽成纯函数，边界一眼可数（`null` = 请求根本没成） */
export function classifyStackStatus(status: number | null): StackState {
  if (status === null) return "down";
  if (status === 200 || status === 206) return "ready";
  if (status === 401 || status === 403) return "key-mismatch";
  if (status === 404) return "schema-missing";
  return "error";
}

export function probeNote(state: StackState, api: string, detail = ""): string {
  switch (state) {
    case "ready":
      return "";
    case "down":
      return `本地 Supabase 栈没起（${api} 连不上）：跑 npx --yes supabase start 再重试`;
    case "key-mismatch":
      return `栈起了但钥匙不对（401/403 ${api}）：重新生成 apps/editor/.env.local 的 anon key`;
    case "schema-missing":
      return `栈起了但没有 docs 表（404）：跑 npx --yes supabase db reset 迁移一遍`;
    case "error":
      return `栈返回异常状态${detail === "" ? "" : ` ${detail}`}：先看 supabase status，再决定是否重跑`;
  }
}

/** 超时故意短：探活失败要快，不能让一条 skip 的判断拖掉 30 秒 */
export const STACK_PROBE_TIMEOUT_MS = 2500;

export async function probeStack(
  api: string,
  key: string,
  timeoutMs: number = STACK_PROBE_TIMEOUT_MS,
): Promise<StackProbe> {
  const base = api.replace(/\/+$/u, "");
  if (base === "" || key === "") return { state: "down", note: probeNote("down", api || "(空 URL)") };
  let status: number | null = null;
  try {
    const res = await fetch(`${base}/rest/v1/docs?select=version&limit=1`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(timeoutMs),
    });
    status = res.status;
  } catch {
    status = null;
  }
  const state = classifyStackStatus(status);
  return { state, note: probeNote(state, base, status === null ? "" : `HTTP ${String(status)}`) };
}
