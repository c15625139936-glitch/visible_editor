/**
 * T42 回收站（假 client 单测）。真库独有的三件事（RLS 禁写、级联删、跨用户不可见）
 * 在 `trash.integration.test.ts`；这里只钉逻辑与边界。
 *
 * 一条假 client 语义前提：迁移新增的列在旧行里根本没有键，假 client 必须把「缺键」当 NULL
 * （`sqlNull`），否则 `.is(col, null)` 会连活行一起滤掉 —— 这正是第一版四条全红的原因。
 */
import type { Doc } from "@repo/schema";
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import type { DataApi } from "./api";
import { TRASH_RETENTION_MS } from "./api";
import { createDataApi } from "./create-data-api";
import { createFakeClient } from "./testing/fake-supabase";

const NOW = 1_700_000_000_000;
const DAY = 24 * 60 * 60 * 1000;

// 能通过 safeParseDoc 的最小合法文档（与 api.test.ts 的 doc 同构）。
const DOC: Doc = {
  version: 1,
  id: "doc_trash",
  title: "回收站里的文档",
  canvas: { width: 1920, height: 1080, background: "#FFFFFF", fps: 30 },
  scenes: [
    { id: "scene_t", name: "开场", duration: 5000, background: "#FFFFFF", elements: [], audio: [], animations: [] },
  ],
};

type Fake = ReturnType<typeof createFakeClient>;

function apiAt(fake: Fake, nowMs: number): DataApi {
  return createDataApi({ client: fake as unknown as SupabaseClient, now: () => nowMs });
}

function setup(): { fake: Fake; api: DataApi } {
  const fake = createFakeClient();
  return { fake, api: apiAt(fake, NOW) };
}

async function make(api: DataApi, name: string): Promise<string> {
  const res = await api.createProject({ name });
  if (!res.ok) throw new Error("建项目失败：" + res.error.code);
  return res.data.id;
}

async function liveIds(api: DataApi): Promise<string[]> {
  const res = await api.listProjects();
  if (!res.ok) throw new Error("列项目失败");
  return res.data.map((p) => p.id);
}

async function trashIds(api: DataApi): Promise<string[]> {
  const res = await api.listTrashedProjects();
  if (!res.ok) throw new Error("列回收站失败");
  return res.data.map((p) => p.id);
}

describe("A10 回收站", () => {
  it("软删：listProjects 里消失、listTrashedProjects 里出现，deletedAtMs 是软删时刻", async () => {
    const { api } = setup();
    const gone = await make(api, "待删");
    const stay = await make(api, "活着");

    const del = await api.deleteProject(gone);
    expect(del.ok).toBe(true);
    if (!del.ok) return;
    expect(del.data.deletedAtMs).toBe(NOW);

    expect(await liveIds(api)).toEqual([stay]);
    expect(await trashIds(api)).toEqual([gone]);
  });

  it("重复软删幂等：换了 now 再删，deleted_at_ms 不刷新（不许靠误点续命 7 天）", async () => {
    const { fake, api } = setup();
    const id = await make(api, "待删");
    const first = await api.deleteProject(id);
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    const later = await apiAt(fake, NOW + DAY).deleteProject(id);
    expect(later.ok).toBe(true);
    if (!later.ok) return;
    expect(later.data.deletedAtMs).toBe(first.data.deletedAtMs);
  });

  it("删不存在的项目：NOT_FOUND，不静默成功", async () => {
    const { api } = setup();
    const res = await api.deleteProject("00000000-0000-0000-0000-000000000000");
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error.code).toBe("NOT_FOUND");
  });

  it("恢复：清空 deleted_at_ms 并刷新 updated_at_ms；没删过的项目恢复得 NOT_FOUND", async () => {
    const { fake, api } = setup();
    const id = await make(api, "进过回收站");
    await api.deleteProject(id);

    // 用「一天后」的时钟恢复：updated_at_ms 若没刷新就仍是 NOW，断言会当场变红
    const back = await apiAt(fake, NOW + DAY).restoreProject(id);
    expect(back.ok).toBe(true);
    if (!back.ok) return;
    expect(back.data.updatedAtMs).toBe(NOW + DAY);

    expect(await liveIds(api)).toEqual([id]);
    expect(await trashIds(api)).toEqual([]);

    const never = await api.restoreProject(await make(api, "没删过"));
    expect(never.ok).toBe(false);
    if (never.ok) return;
    expect(never.error.code).toBe("NOT_FOUND");
  });

  it("清理只删到期项：正好满 7 天删、差 1 毫秒不删", async () => {
    const { fake, api } = setup();
    // P1 在 NOW 软删，P2 在 NOW+1 软删：两条只差 1ms，用 purge 的 nowMs 压边界
    const p1 = await make(api, "早 1ms");
    const p2 = await make(api, "晚 1ms");
    await api.deleteProject(p1);
    await apiAt(fake, NOW + 1).deleteProject(p2);

    // cutoff = NOW：`<=` 命中 P1，差 1ms 的 P2 留下
    const firstPurge = await api.purgeTrashedProjects(NOW + TRASH_RETENTION_MS);
    expect(firstPurge.ok).toBe(true);
    if (!firstPurge.ok) return;
    expect(firstPurge.data.purged).toBe(1);
    expect(await trashIds(api)).toEqual([p2]);

    // cutoff = NOW+1：P2 现在正好到期
    const secondPurge = await api.purgeTrashedProjects(NOW + 1 + TRASH_RETENTION_MS);
    expect(secondPurge.ok).toBe(true);
    if (!secondPurge.ok) return;
    expect(secondPurge.data.purged).toBe(1);
    expect(await trashIds(api)).toEqual([]);
  });

  it("清理会级联带走文档行：purge 后 getDoc 变 NOT_FOUND", async () => {
    const { api } = setup();
    const id = await make(api, "带文档");
    const saved = await api.saveDoc(id, DOC, 0);
    expect(saved.ok).toBe(true);

    await api.deleteProject(id);
    // 软删期间文档仍可读（恢复前要能预览），但不该还能写 —— 后者由真库 RLS 用例证
    const stillReadable = await api.getDoc(id);
    expect(stillReadable.ok).toBe(true);

    const purge = await api.purgeTrashedProjects(NOW + TRASH_RETENTION_MS);
    expect(purge.ok).toBe(true);

    const gone = await api.getDoc(id);
    expect(gone.ok).toBe(false);
    if (gone.ok) return;
    expect(gone.error.code).toBe("NOT_FOUND");
  });
});
