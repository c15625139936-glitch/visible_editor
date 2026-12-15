// T41 真库验收。默认 skip：CI 无库时不红。
// 跑法：npx --yes supabase start && npx --yes supabase db reset && \
//   eval "$(npx --yes supabase status -o env | sed -e 's/^API_URL=/SUPABASE_URL=/' -e 's/^ANON_KEY=/SUPABASE_ANON_KEY=/' -e 's/^JWT_SECRET=/SUPABASE_JWT_SECRET=/')" && \
//   SUPABASE_INTEGRATION=1 pnpm --filter @repo/data test
//
// 假 client（api.test.ts）证不了两件事，只能在这里证：
//  ① 快照是触发器写的 —— 假 client 里没有触发器，saveDoc 不会产生 doc_versions 行；
//  ② "历史只读"是 RLS 层面的 —— 连 owner 自己 insert 一条都得被 42501 挡住。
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
  id: "doc_t41",
  title: "第一版",
  canvas: { width: 1920, height: 1080, background: "#FFFFFF", fps: 30 },
  scenes: [
    { id: "scene_1", name: "开场", duration: 5000, background: "#FFFFFF", elements: [], audio: [], animations: [] },
  ],
};
const docV2: Doc = { ...docV1, title: "第二版" };

function build(who: "A" | "B"): { client: SupabaseClient; api: DataApi } {
  const client = createIdentityClient(env, who);
  return { client, api: createDataApi({ client, now: () => Date.now() }) };
}

describe.runIf(run)("T41 版本历史真库验收", () => {
  // 不能在 suite 工厂里 build：Vitest 在 describe.runIf(false) 下**仍会执行工厂函数**
  // （与 jest 的 describe.skip 不同），那时 anonKey 为空 -> createClient 抛
  // "supabaseKey is required"，整个文件被记成 "Failed Suites (0 test)"，门禁必红。
  // rls.matrix 一直把建 client 放进 beforeAll，所以从没踩到；这是本刀新写的文件。
  let a!: { readonly client: SupabaseClient; readonly api: DataApi };
  let projectId: ProjectId | undefined;

  beforeAll(async () => {
    expect(env.anonKey, "SUPABASE_ANON_KEY 必须设置才能跑真库").not.toBe("");
    a = build("A");
    const created = await a.api.createProject({ name: `t41-${Date.now()}` });
    if (!created.ok) throw new Error(`createProject 失败：${created.error.code}`);
    projectId = created.data.id;

    const v1 = await a.api.saveDoc(projectId, docV1, 0);
    if (!v1.ok) throw new Error(`首存失败：${v1.error.code}`);
    expect(v1.data.version).toBe(1);

    const v2 = await a.api.saveDoc(projectId, docV2, 1);
    if (!v2.ok) throw new Error(`二存失败：${v2.error.code}`);
    expect(v2.data.version).toBe(2);
  });

  afterAll(async () => {
    if (projectId === undefined) return;
    // 删项目会 cascade 掉 docs 与 doc_versions，测试不留垃圾。
    await a.client.from("projects").delete().eq("id", projectId);
  });

  it("saveDoc 的 insert 与 update 都被触发器留痕：list = [2,1]，v1 payload 可取回", async () => {
    const list = await a.api.listDocVersions(projectId as ProjectId, 10);
    if (!list.ok) throw new Error(`list 失败：${list.error.code}`);
    expect(list.data.map((r) => r.version)).toEqual([2, 1]);

    const snap = await a.api.getDocVersion(projectId as ProjectId, 1);
    if (!snap.ok) throw new Error(`get 失败：${snap.error.code}`);
    expect(snap.data.doc.title).toBe("第一版");
  });

  it("回滚把旧 payload 追加成新版本，且回滚后能继续编辑", async () => {
    const pid = projectId as ProjectId;
    const restored = await a.api.restoreDocVersion(pid, 1, 2);
    if (!restored.ok) throw new Error(`restore 失败：${restored.error.code}`);
    expect(restored.data.version).toBe(3);
    expect(restored.data.doc.title).toBe("第一版");

    // 回滚自己产生的写入也被留痕：历史是 append-only，不是"回到过去"。
    const list = await a.api.listDocVersions(pid, 10);
    if (!list.ok) throw new Error("list 失败");
    expect(list.data.map((r) => r.version)).toEqual([3, 2, 1]);

    // 台账验收口径「回滚后可继续编辑」：拿回滚返回的 version 当乐观锁基线继续存。
    const next = await a.api.saveDoc(pid, docV2, restored.data.version);
    expect(next.ok).toBe(true);
    if (next.ok) expect(next.data.version).toBe(4);
  });

  it("历史只读：owner 自己 insert 也被拒，外人既看不见也读不到", async () => {
    const pid = projectId as ProjectId;
    const forgedRow = { project_id: pid, version: 999, payload: docV1, created_at_ms: 1 };

    // 最强的断言：连 owner 都伪造不了历史（只有触发器能写）。
    const forgedByOwner = await a.client.from("doc_versions").insert(forgedRow);
    expect(forgedByOwner.error?.code).toBe("42501");

    const b = build("B");
    const list = await b.api.listDocVersions(pid, 10);
    expect(list.ok).toBe(true); // RLS 过滤成空，不是报错
    if (list.ok) expect(list.data).toEqual([]);

    const snap = await b.api.getDocVersion(pid, 1);
    expect(snap.ok).toBe(false);
    if (!snap.ok) expect(snap.error.code).toBe("NOT_FOUND");

    const forgedByOther = await b.client.from("doc_versions").insert(forgedRow);
    expect(forgedByOther.error?.code).toBe("42501");
  });
});
