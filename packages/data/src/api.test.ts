import type { Doc } from "@repo/schema";
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import type { DataApi, DocRecord } from "./api";
import { createDataApi } from "./create-data-api";
import { createFakeClient } from "./testing/fake-supabase";

const FIXED_NOW = 1700000000123;

// 一份能通过 safeParseDoc 的最小合法文档。
const doc: Doc = {
  version: 1,
  id: "doc_demo",
  title: "示例",
  canvas: { width: 1920, height: 1080, background: "#FFFFFF", fps: 30 },
  scenes: [
    { id: "scene_1", name: "开场", duration: 5000, background: "#FFFFFF", elements: [], audio: [], animations: [] },
  ],
};

type ConflictCause = { readonly current: DocRecord | null };

function setup(): { fake: ReturnType<typeof createFakeClient>; now: () => number; api: DataApi } {
  const fake = createFakeClient();
  const now = vi.fn(() => FIXED_NOW);
  const api = createDataApi({ client: fake as unknown as SupabaseClient, now });
  return { fake, now: now as () => number, api };
}

describe("A2 方法数量", () => {
  it("createDataApi 恰好产出 12 个方法", () => {
    const { api } = setup();
    expect(Object.keys(api)).toHaveLength(12);
  });
});

describe("A3 乐观锁真冲突", () => {
  it("更新竞态：同一 expected 连存两次，第二次 CONFLICT 且带 current、message 无版本数字", async () => {
    const { fake, api } = setup();
    fake.tables.docs?.push({ project_id: "p1", version: 1, payload: doc, updated_at_ms: 1 });

    const first = await api.saveDoc("p1", doc, 1);
    expect(first.ok).toBe(true);
    if (first.ok) expect(first.data.version).toBe(2);

    // 用同一个陈旧 expected=1 再存：update … eq(version,1) 命中 0 行 -> 冲突。
    const second = await api.saveDoc("p1", doc, 1);
    expect(second.ok).toBe(false);
    if (!second.ok) {
      expect(second.error.code).toBe("CONFLICT");
      expect(second.error.message).not.toMatch(/\d/); // 不把版本号拼进 message
      const cause = second.error.cause as ConflictCause;
      expect(cause.current?.version).toBe(2);
    }
  });

  it("插入竞态：expected=0 连存两次，第二次 CONFLICT 且 current.version===1（对齐派发书字面）", async () => {
    const { api } = setup();
    const first = await api.saveDoc("p2", doc, 0);
    expect(first.ok).toBe(true);
    if (first.ok) expect(first.data.version).toBe(1);

    const second = await api.saveDoc("p2", doc, 0);
    expect(second.ok).toBe(false);
    if (!second.ok) {
      expect(second.error.code).toBe("CONFLICT");
      expect(second.error.message).not.toMatch(/\d/);
      const cause = second.error.cause as ConflictCause;
      expect(cause.current?.version).toBe(1);
    }
  });

  it("越权/不可见 0 行：docs 无可见行时 saveDoc 回 NOT_FOUND，绝不 CONFLICT、不带 cause.current（CHG-035 D6）", async () => {
    const { api } = setup();
    // docs 表空：模拟 B 的 update 被 RLS 过滤命中 0 行，重读也 NOT_FOUND。
    const res = await api.saveDoc("not-mine", doc, 1);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe("NOT_FOUND");
      expect(res.error.cause).toBeUndefined();
    }
  });
});

describe("A4 时间只有 deps.now", () => {
  it("写入的 updated_at_ms / created_at_ms 全部等于注入的 now()", async () => {
    const { fake, api } = setup();

    const created = await api.createProject({ name: "N" });
    expect(created.ok).toBe(true);
    expect(fake.tables.projects?.[0]?.updated_at_ms).toBe(FIXED_NOW);

    await api.saveDoc("p1", doc, 0);
    expect(fake.tables.docs?.[0]?.updated_at_ms).toBe(FIXED_NOW);

    await api.beginAssetUpload({ projectId: "p1", fileName: "f.png", mimeType: "image/png", byteSize: 10 });
    expect(fake.tables.assets?.[0]?.created_at_ms).toBe(FIXED_NOW);
  });
});

describe("A5 绝不抛", () => {
  it("from() 直接抛错时，读/写/删各一均返回 ok:false 而非 reject", async () => {
    const fake = createFakeClient();
    fake.throwOnFrom = true;
    const api = createDataApi({ client: fake as unknown as SupabaseClient, now: () => FIXED_NOW });

    const read = await api.getProject("p1");
    const write = await api.saveDoc("p1", doc, 1);
    const del = await api.deleteAsset("a1");

    expect(read.ok).toBe(false);
    expect(write.ok).toBe(false);
    expect(del.ok).toBe(false);
  });
});

describe("A7 半成品不可见", () => {
  it("begin 后 list/get 都看不到；commit 后出现且宽高/时长为传入值", async () => {
    const { api } = setup();

    const begun = await api.beginAssetUpload({
      projectId: "p1",
      fileName: "pixel.png",
      mimeType: "image/png",
      byteSize: 1024,
    });
    expect(begun.ok).toBe(true);
    if (!begun.ok) return;
    const assetId = begun.data.assetId;

    const listBefore = await api.listAssets("p1");
    expect(listBefore.ok).toBe(true);
    if (listBefore.ok) expect(listBefore.data.some((a) => a.id === assetId)).toBe(false);

    const getBefore = await api.getAsset(assetId);
    expect(getBefore.ok).toBe(false);
    if (!getBefore.ok) expect(getBefore.error.code).toBe("NOT_FOUND");

    const committed = await api.commitAssetUpload(assetId, { width: 800, height: 600, durationMs: 5000 });
    expect(committed.ok).toBe(true);
    if (committed.ok) {
      expect(committed.data.width).toBe(800);
      expect(committed.data.height).toBe(600);
      expect(committed.data.durationMs).toBe(5000);
    }

    const listAfter = await api.listAssets("p1");
    if (listAfter.ok) expect(listAfter.data.some((a) => a.id === assetId)).toBe(true);

    const getAfter = await api.getAsset(assetId);
    expect(getAfter.ok).toBe(true);
  });
});

describe("A8 坏文档不进库", () => {
  it("scenes 为空的 doc -> VALIDATION，且假 client 写入次数为 0", async () => {
    const { fake, api } = setup();
    const before = fake.writes;
    const badDoc = { ...doc, scenes: [] } as unknown as Doc;

    const result = await api.saveDoc("p1", badDoc, 1);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("VALIDATION");
    expect(fake.writes).toBe(before); // 报了错，但一次都没写
  });
});
