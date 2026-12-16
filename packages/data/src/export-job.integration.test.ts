// T37 真库验收。默认 skip；跑法同 trash.integration.test.ts（Docker + supabase start + db reset）。
//
// 假 client 证不了三件事，只能在这里证：
//  ① partial unique index：同一项目第二个「非终态」任务必须被拒（23505 -> CONFLICT）——
//     这是「队列」的库级含义，假 client 不模拟索引；
//  ② 软删期间不可新建任务：insert 策略只判 `is_project_live`，删掉后连 owner 自己都得 42501；
//  ③ B 看不到 A 的任务（select 策略），以及 realtime 订阅能真正建起来（publication 已发布该表）。
import type { Doc } from "@repo/schema";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DataApi, ProjectId } from "./api";
import { createDataApi } from "./create-data-api";
import { createIdentityClient, envFromProcess } from "./testing/clients";

const run = process.env.SUPABASE_INTEGRATION === "1";
const env = envFromProcess();

const docV1: Doc = {
  version: 1,
  id: "doc_t37",
  title: "导出任务验收",
  canvas: { width: 1920, height: 1080, background: "#FFFFFF", fps: 30 },
  scenes: [
    { id: "scene_1", name: "开场", duration: 5000, background: "#FFFFFF", elements: [], audio: [], animations: [] },
  ],
};

function build(who: "A" | "B"): { client: SupabaseClient; api: DataApi } {
  const client = createIdentityClient(env, who);
  return { client, api: createDataApi({ client, now: () => Date.now() }) };
}

describe.runIf(run)("T37 导出任务真库验收", () => {
  // 工厂里不许建 client：describe.runIf(false) 下工厂仍会执行（T41 的教训）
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

  it("EXP-03 在真库同样不写行：超 5 分钟返回 VALIDATION 且清单为空", async () => {
    const pid = await seed("t37-over");
    const res = await a.api.createExportJob({
      projectId: pid, docVersion: 1, target: "webm_1080p", durationMs: 6 * 60 * 1000,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("VALIDATION");
    const listed = await a.api.listExportJobs(pid);
    expect(listed.ok).toBe(true);
    if (listed.ok) expect(listed.data).toHaveLength(0);
  });

  it("同项目第二个非终态任务被 partial unique index 拒（CONFLICT）", async () => {
    const pid = await seed("t37-queue");
    const first = await a.api.createExportJob({
      projectId: pid, docVersion: 1, target: "webm_1080p", durationMs: 60_000,
    });
    expect(first.ok).toBe(true);
    const second = await a.api.createExportJob({
      projectId: pid, docVersion: 1, target: "webm_720p", durationMs: 60_000,
    });
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.error.code).toBe("CONFLICT");
  });

  it("终态不占位：置 failed 之后可以再建一个新任务", async () => {
    const pid = await seed("t37-retry");
    const first = await a.api.createExportJob({
      projectId: pid, docVersion: 1, target: "webm_1080p", durationMs: 60_000,
    });
    if (!first.ok) throw new Error("建任务失败");
    const failed = await a.api.updateExportJob(first.data.id, {
      status: "failed", errorReason: "encoder reset",
    });
    expect(failed.ok).toBe(true);
    const again = await a.api.createExportJob({
      projectId: pid, docVersion: 1, target: "webm_720p", durationMs: 60_000,
    });
    expect(again.ok).toBe(true);
  });

  it("项目进回收站后不能新建任务（insert 只判 is_project_live）", async () => {
    const pid = await seed("t37-trashed");
    const removed = await a.api.deleteProject(pid);
    expect(removed.ok).toBe(true);
    const res = await a.api.createExportJob({
      projectId: pid, docVersion: 1, target: "webm_720p", durationMs: 60_000,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("UNAUTHORIZED");
  });

  it("B 看不到 A 的任务", async () => {
    const pid = await seed("t37-other");
    const created = await a.api.createExportJob({
      projectId: pid, docVersion: 1, target: "webm_1080p", durationMs: 60_000,
    });
    expect(created.ok).toBe(true);
    const listed = await b.api.listExportJobs(pid);
    expect(listed.ok).toBe(true);
    if (listed.ok) expect(listed.data).toHaveLength(0);
  });

  it("realtime 订阅能建起来（publication 已发布 export_jobs）", async () => {
    const pid = await seed("t37-realtime");
    const sub = a.api.subscribeExportJobs(pid, () => undefined);
    expect(sub.ok).toBe(true);
    if (sub.ok) sub.data.unsubscribe();
  });
});
