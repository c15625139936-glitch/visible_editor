/**
 * T37 导出任务（假 client 单测）。真库独有的事（RLS、partial unique index 冲突、realtime）
 * 在集成层验；这里钉三件逻辑事：
 *
 * ① EXP-03：时长超 5 分钟**不写库**——"不创建任务"与"创建后失败"是两件事；
 * ② 进度回填只写给过的列（没给的不动，否则会把已有进度抹成 null）；
 * ③ EXP-04：重试不换 `doc_version`，只把 attempts + 1、进度清零。
 *
 * `subscribeExportJobs` 不在这里测：假 client 没有 `channel`，订阅语义只有真库能验。
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import type { DataApi } from "./api";
import { EXPORT_MAX_DURATION_MS } from "./api";
import { createDataApi } from "./create-data-api";
import { createFakeClient } from "./testing/fake-supabase";

const NOW = 1_700_000_000_000;
const PROJECT_ID = "aaaaaaaa-0000-0000-0000-000000000001";

type Fake = ReturnType<typeof createFakeClient>;

function apiAt(fake: Fake, nowMs: number): DataApi {
  return createDataApi({ client: fake as unknown as SupabaseClient, now: () => nowMs });
}

function setup(): { fake: Fake; api: DataApi } {
  const fake = createFakeClient();
  return { fake, api: apiAt(fake, NOW) };
}

describe("T37 导出任务", () => {
  it("EXP-03：6 分钟作品被前置拦截，且列表里不留任务", async () => {
    const { api } = setup();
    const res = await api.createExportJob({
      projectId: PROJECT_ID,
      docVersion: 3,
      target: "webm_1080p",
      durationMs: 6 * 60 * 1000,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("VALIDATION");
    const listed = await api.listExportJobs(PROJECT_ID);
    expect(listed.ok).toBe(true);
    if (listed.ok) expect(listed.data).toHaveLength(0);
  });

  it("恰好 5 分钟是允许的（边界取 <=）", async () => {
    const { api } = setup();
    const res = await api.createExportJob({
      projectId: PROJECT_ID,
      docVersion: 3,
      target: "webm_720p",
      durationMs: EXPORT_MAX_DURATION_MS,
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.status).toBe("queued");
      expect(res.data.attempts).toBe(1);
      expect(res.data.framesEncoded).toBe(0);
      expect(res.data.docVersion).toBe(3);
    }
  });

  it("进度回填只改给过的列", async () => {
    const { api } = setup();
    const created = await api.createExportJob({
      projectId: PROJECT_ID,
      docVersion: 3,
      target: "webm_1080p",
      durationMs: 60_000,
    });
    if (!created.ok) throw new Error("建任务失败");
    const first = await api.updateExportJob(created.data.id, {
      status: "running",
      framesTotal: 300,
      framesEncoded: 120,
    });
    if (!first.ok) throw new Error("回填失败");
    expect(first.data.framesTotal).toBe(300);
    expect(first.data.framesEncoded).toBe(120);
    expect(first.data.framesDropped).toBe(0); // 没给的列不动

    const second = await api.updateExportJob(created.data.id, { framesEncoded: 200 });
    if (!second.ok) throw new Error("回填失败");
    expect(second.data.framesTotal).toBe(300); // 上一次写的值还在
    expect(second.data.framesEncoded).toBe(200);
  });

  it("EXP-04：重试不换快照版本，attempts + 1 且进度清零", async () => {
    const { api } = setup();
    const created = await api.createExportJob({
      projectId: PROJECT_ID,
      docVersion: 3,
      target: "webm_1080p",
      durationMs: 60_000,
    });
    if (!created.ok) throw new Error("建任务失败");
    const failed = await api.updateExportJob(created.data.id, {
      status: "failed",
      framesTotal: 300,
      framesEncoded: 200,
      errorReason: "encoder reset",
    });
    if (!failed.ok) throw new Error("标记失败失败");

    const retried = await api.retryExportJob(created.data.id);
    expect(retried.ok).toBe(true);
    if (retried.ok) {
      expect(retried.data.docVersion).toBe(3);
      expect(retried.data.attempts).toBe(2);
      expect(retried.data.framesEncoded).toBe(0);
      expect(retried.data.errorReason).toBeNull();
      expect(retried.data.status).toBe("queued");
    }
  });

  it("进行中的任务不能重试", async () => {
    const { api } = setup();
    const created = await api.createExportJob({
      projectId: PROJECT_ID,
      docVersion: 3,
      target: "webm_1080p",
      durationMs: 60_000,
    });
    if (!created.ok) throw new Error("建任务失败");
    const running = await api.updateExportJob(created.data.id, { status: "running" });
    if (!running.ok) throw new Error("置 running 失败");
    const retried = await api.retryExportJob(created.data.id);
    expect(retried.ok).toBe(false);
    if (!retried.ok) expect(retried.error.code).toBe("VALIDATION");
  });

  it("清单按创建时间倒序，limit 生效", async () => {
    const { fake } = setup();
    const older = apiAt(fake, NOW);
    const newer = apiAt(fake, NOW + 500);
    const a = await older.createExportJob({
      projectId: PROJECT_ID, docVersion: 1, target: "webm_720p", durationMs: 10_000,
    });
    const b = await newer.createExportJob({
      projectId: PROJECT_ID, docVersion: 2, target: "webm_720p", durationMs: 10_000,
    });
    if (!a.ok || !b.ok) throw new Error("建任务失败");
    const listed = await newer.listExportJobs(PROJECT_ID, 1);
    expect(listed.ok).toBe(true);
    if (listed.ok) {
      expect(listed.data).toHaveLength(1);
      expect(listed.data[0]?.id).toBe(b.data.id);
    }
  });
});
