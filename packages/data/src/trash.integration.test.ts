// T42 真库验收。默认 skip；跑法同 versions.integration.test.ts（Docker + supabase start + db reset）。
//
// 假 client 证不了三件事，只能在这里证：
//  ① 软删期间「可读不可写」是 RLS 层面的 —— `docs_update_own` 已改判 `is_project_live`，
//     连 owner 自己 saveDoc 都得被 42501 挡住，而 getDoc 仍能读（恢复前要能预览）；
//  ② 恢复要真的把 updated_at_ms 推到当前时刻；
//  ③ 跨用户不可见：B 的回收站里不许出现 A 的项目。
import type { Doc } from "@repo/schema";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DataApi, ProjectId } from "./api";
import { createDataApi } from "./create-data-api";
import { createIdentityClient, envFromProcess } from "./testing/clients";

const run = process.env.SUPABASE_INTEGRATION === "1";
const env = envFromProcess();

const DAY_MS = 24 * 60 * 60 * 1000;

const docV1: Doc = {
  version: 1,
  id: "doc_t42",
  title: "回收站验收",
  canvas: { width: 1920, height: 1080, background: "#FFFFFF", fps: 30 },
  scenes: [
    { id: "scene_1", name: "开场", duration: 5000, background: "#FFFFFF", elements: [], audio: [], animations: [] },
  ],
};

function build(who: "A" | "B"): { client: SupabaseClient; api: DataApi } {
  const client = createIdentityClient(env, who);
  return { client, api: createDataApi({ client, now: () => Date.now() }) };
}

describe.runIf(run)("T42 回收站真库验收", () => {
  // 工厂里不许建 client：Vitest 在 describe.runIf(false) 下仍会执行工厂函数，
  // 那时 anonKey 为空 -> createClient 抛错 -> 整文件变 Failed Suites（T41 的教训）。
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
    for (const pid of touched) {
      // 已被 purge 的行不存在，delete 打成 0 行也算成功，不留垃圾。
      await a.client.from("projects").delete().eq("id", pid);
    }
  });

  it("软删后：列表消失、回收站可见、可读不可写（42501）", async () => {
    const pid = await seed("t42-soft");
    const del = await a.api.deleteProject(pid);
    expect(del.ok).toBe(true);

    const live = await a.api.listProjects();
    if (!live.ok) throw new Error(`listProjects 失败：${live.error.code}`);
    expect(live.data.map((p) => p.id)).not.toContain(pid);

    const trash = await a.api.listTrashedProjects();
    if (!trash.ok) throw new Error(`listTrashedProjects 失败：${trash.error.code}`);
    const row = trash.data.find((p) => p.id === pid);
    expect(row).toBeDefined();
    expect((row?.deletedAtMs ?? 0) > 0).toBe(true);

    // 可读：恢复前要能预览
    const readable = await a.api.getDoc(pid);
    expect(readable.ok).toBe(true);

    // 不可写：owner 自己也被 RLS 挡住
    const blocked = await a.api.saveDoc(pid, { ...docV1, title: "回收站里改" }, 1);
    expect(blocked.ok).toBe(false);
    if (blocked.ok) return;
    expect(blocked.error.code).toBe("UNAUTHORIZED");
  });

  it("恢复：回到列表、updated_at_ms 刷新、之后能继续保存", async () => {
    const pid = await seed("t42-restore");
    await a.api.deleteProject(pid);

    const beforeRestore = Date.now();
    const back = await a.api.restoreProject(pid);
    if (!back.ok) throw new Error(`restoreProject 失败：${back.error.code}`);
    expect(back.data.updatedAtMs).toBeGreaterThanOrEqual(beforeRestore);

    const live = await a.api.listProjects();
    if (!live.ok) throw new Error("listProjects 失败");
    expect(live.data.map((p) => p.id)).toContain(pid);

    const saved = await a.api.saveDoc(pid, { ...docV1, title: "恢复后继续编辑" }, 1);
    if (!saved.ok) throw new Error(`恢复后保存失败：${saved.error.code}`);
    expect(saved.data.version).toBe(2);
  });

  it("清理：把 deleted_at_ms 回拨 8 天后 purge 生效，文档随之消失，且 B 看不见", async () => {
    const pid = await seed("t42-purge");
    await a.api.deleteProject(pid);

    // 回拨软删时间：projects 的 update 策略仍是 oǒner-only（未收紧），owner 自己改列完全可以
    const backdated = await a.client
      .from("projects")
      .update({ deleted_at_ms: Date.now() - 8 * DAY_MS })
      .eq("id", pid);
    expect(backdated.error).toBeNull();

    const purged = await a.api.purgeTrashedProjects();
    if (!purged.ok) throw new Error(`purge 失败：${purged.error.code}`);
    expect(purged.data.purged).toBeGreaterThanOrEqual(1);

    const doc = await a.api.getDoc(pid);
    expect(doc.ok).toBe(false);
    if (doc.ok) return;
    expect(doc.error.code).toBe("NOT_FOUND");

    const bTrash = await b.api.listTrashedProjects();
    if (!bTrash.ok) throw new Error(`B 列回收站失败：${bTrash.error.code}`);
    expect(bTrash.data.map((p) => p.id)).not.toContain(pid);
  });
});
