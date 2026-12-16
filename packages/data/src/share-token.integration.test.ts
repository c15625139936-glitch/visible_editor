// T36 真库验收。默认 skip；跑法同 trash / export-job 集成用例（Docker + supabase start + db reset + 三变量）。
//
// 假 client 证不了的三件事，只能在这里证：
//  ① 再次发布把旧令牌撤成不可用（一项目同时只有一条有效，是库级 partial unique 的含义）；
//  ② 直接插两条 revoked_at_ms is null 的行 -> 第二条必须 23505（索引真的在拦）；
//  ③ B 账号往 A 的项目插令牌 -> 42501（insert 策略的 with check 拦，而不是 using 静默 0 行）。
//
// ②③ 直接用原始 client 断言 pg 错误码，不依赖 toResult 的错误码映射：库级行为才是这三条要证的。
import type { Doc } from "@repo/schema";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DataApi, ProjectId } from "./api";
import { isShareTokenLive } from "./api";
import { createDataApi } from "./create-data-api";
import { createIdentityClient, envFromProcess } from "./testing/clients";

const run = process.env.SUPABASE_INTEGRATION === "1";
const env = envFromProcess();

const docV1: Doc = {
  version: 1,
  id: "doc_t36",
  title: "分享令牌验收",
  canvas: { width: 1920, height: 1080, background: "#FFFFFF", fps: 30 },
  scenes: [
    { id: "scene_1", name: "开场", duration: 5000, background: "#FFFFFF", elements: [], audio: [], animations: [] },
  ],
};

function build(who: "A" | "B"): { client: SupabaseClient; api: DataApi } {
  const client = createIdentityClient(env, who);
  return { client, api: createDataApi({ client, now: () => Date.now() }) };
}

/** 令牌必须是 32..128 字符（迁移 check 约束），与实现同口径：两段 uuid = 72 */
function tokenOf(prefix: string): string {
  return `${prefix}${Date.now().toString(36)}${globalThis.crypto.randomUUID().replaceAll("-", "")}`;
}

describe.runIf(run)("T36 分享令牌真库验收", () => {
  // 工厂里不许建 client：describe.runIf(false) 下工厂仍会执行
  let a!: { readonly client: SupabaseClient; readonly api: DataApi };
  let b!: { readonly client: SupabaseClient; readonly api: DataApi };
  const touched: ProjectId[] = [];

  async function seed(name: string): Promise<ProjectId> {
    const created = await a.api.createProject({ name: `${name}-${Date.now()}` });
    if (!created.ok) throw new Error(`createProject 失败：${created.error.code}`);
    const pid = created.data.id;
    touched.push(pid);
    const saved = await a.api.saveDoc(pid, docV1, 0);
    if (!saved.ok) throw new Error(`首存失败：${saved.error.code}`);
    return pid;
  }

  beforeAll(async () => {
    expect(env.anonKey, "SUPABASE_ANON_KEY 必须设置才能跑真库").not.toBe("");
    a = build("A");
    b = build("B");
  });

  afterAll(async () => {
    for (const pid of touched) await a.api.restoreProject(pid);
  });

  it("再次发布把旧令牌撤成不可用：项目里只剩一条活令牌", async () => {
    const pid = await seed("t36-rotate");
    const first = await a.api.createShareToken({ projectId: pid, docVersion: 1 });
    expect(first.ok, `首次发布失败：${first.ok ? "" : first.error.code}`).toBe(true);
    if (!first.ok) return;

    const second = await a.api.createShareToken({ projectId: pid, docVersion: 1 });
    expect(second.ok, `再次发布失败：${second.ok ? "" : second.error.code}`).toBe(true);
    if (!second.ok) return;
    expect(second.data.token).not.toBe(first.data.token);

    const listed = await a.api.listShareTokens(pid);
    expect(listed.ok).toBe(true);
    if (!listed.ok) return;

    const rows = listed.data;
    expect(rows.length).toBeGreaterThanOrEqual(2);
    const oldRow = rows.find((r) => r.token === first.data.token);
    expect(oldRow, "旧令牌行必须还在（撤回不是删除）").toBeDefined();
    expect(oldRow?.revokedAtMs, "旧令牌必须被撤回").not.toBeNull();
    expect(isShareTokenLive(oldRow!, Date.now()), "撤回后的令牌不可用").toBe(false);

    const liveRows = rows.filter((r) => isShareTokenLive(r, Date.now()));
    expect(liveRows.map((r) => r.token), "同时只允许一条活令牌").toEqual([second.data.token]);
  });

  it("直插两条活令牌：第二条撞 share_tokens_one_live_idx（23505）", async () => {
    const pid = await seed("t36-one-live");
    const insertLive = (token: string) =>
      a.client.from("share_tokens").insert({
        token,
        project_id: pid,
        doc_version: 1,
        created_at_ms: Date.now(),
        revoked_at_ms: null,
        expires_at_ms: null,
      });

    const first = await insertLive(tokenOf("one-live-a-"));
    expect(first.error, `第一条活令牌不该被拒：${first.error?.message ?? ""}`).toBeNull();

    const second = await insertLive(tokenOf("one-live-b-"));
    expect(second.error?.code, "第二条活令牌必须被 partial unique 拒").toBe("23505");
  });

  it("B 往 A 的项目插令牌：with check 拦截，42501", async () => {
    const pid = await seed("t36-rls");
    const res = await b.client.from("share_tokens").insert({
      token: tokenOf("b-intrude-"),
      project_id: pid,
      doc_version: 1,
      created_at_ms: Date.now(),
      revoked_at_ms: null,
      expires_at_ms: null,
    });
    expect(res.error?.code, "非 owner 插入必须抛 42501，而不是静默成功").toBe("42501");
    expect(res.data, "被拒时不该有写入行").toBeNull();
  });
});
