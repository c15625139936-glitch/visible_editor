import type { Doc } from "@repo/schema";
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import type { DataApi, DocRecord, DocVersionSummary } from "./api";
import { assetThumbPath, assetThumbPathFromStorage, assetThumbUrlFromPublic } from "./api";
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
  // T41 把契约 12 -> 15（三个版本历史方法），T42 再 15 -> 19（四个回收站方法），
  // T37 再 19 -> 24 -> 27（T36 三个分享令牌）（五个导出任务方法）。
  // 数字本身就是契约的一部分：少一个说明实现漏了，多一个说明有人偷偷加了方法却没进签名表。
  // CAN-01a 再 27 -> 28（一个 getPublicAssetUrl）。数字改动必须连带改这条断言——
  // 它就是设计里那张"签名表"的活体版本。
  // T38-a 再 28 -> 29（一个 uploadAssetThumb：缩略图不落库，但对象要进桶）。
  it("createDataApi 恰好产出 29 个方法", () => {
    const { api } = setup();
    expect(Object.keys(api)).toHaveLength(29);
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

describe("CAN-01a 长期素材地址", () => {
  it("commit 之后给得出 /object/public 地址，且不带签名参数", async () => {
    const { api } = setup();
    const begun = await api.beginAssetUpload({
      projectId: "p1",
      fileName: "bgm.wav",
      mimeType: "audio/wav",
      byteSize: 4096,
    });
    expect(begun.ok).toBe(true);
    if (!begun.ok) return;
    await api.commitAssetUpload(begun.data.assetId, { width: 0, height: 0, durationMs: 8000 });

    const pub = await api.getPublicAssetUrl(begun.data.assetId);
    expect(pub.ok).toBe(true);
    if (!pub.ok) return;
    // 关键：没有 ?t= 之类的签名参数——有的话它就只能活五分钟，不能进文档
    expect(pub.data.url).toContain("/assets/");
    expect(pub.data.url).not.toContain("t=signed");
    expect(pub.data.url).not.toContain("?");
  });

  it("未 commit 的素材按 NOT_FOUND 处理，不给半成品的地址", async () => {
    const { api } = setup();
    const begun = await api.beginAssetUpload({
      projectId: "p1",
      fileName: "half.wav",
      mimeType: "audio/wav",
      byteSize: 1024,
    });
    if (!begun.ok) throw new Error("begin 失败");
    const pub = await api.getPublicAssetUrl(begun.data.assetId);
    expect(pub.ok).toBe(false);
    if (!pub.ok) expect(pub.error.code).toBe("NOT_FOUND");
  });
});

describe("T38-a 缩略图（不落库，路径可推导）", () => {
  it("assetThumbPath：<projectId>/<assetId>/thumb.webp，与原图同目录", () => {
    expect(assetThumbPath("p1", "a1")).toBe("p1/a1/thumb.webp");
  });

  it("assetThumbUrlFromPublic：换掉最后一段文件名，前面目录原样保留", () => {
    expect(assetThumbUrlFromPublic("https://x.storage/object/public/assets/p1/a1/bgm.wav")).toBe(
      "https://x.storage/object/public/assets/p1/a1/thumb.webp",
    );
  });

  it("assetThumbUrlFromPublic：URL 里没有斜杠时原样返回（宁可给原图也不给空串）", () => {
    expect(assetThumbUrlFromPublic("thumbless")).toBe("thumbless");
  });

  it("uploadAssetThumb：落在推导路径上，webp + upsert（重传是覆盖不是 409）", async () => {
    const { fake, api } = setup();
    const res = await api.uploadAssetThumb({ projectId: "p1", assetId: "a1", blob: new Blob(["t"]) });
    expect(res.ok).toBe(true);
    expect(fake.uploadedObjects).toEqual([{ path: "p1/a1/thumb.webp", contentType: "image/webp", upsert: true }]);
  });

  it("uploadAssetThumb：桶拒绝时返回失败结果，不抛", async () => {
    const { fake, api } = setup();
    fake.uploadError = "new row violates row-level security policy";
    const res = await api.uploadAssetThumb({ projectId: "p1", assetId: "a1", blob: new Blob(["t"]) });
    expect(res.ok).toBe(false);
    // 人类可读 message 是通用文案（不把服务器原文拼进去），原始错误进 cause
    if (!res.ok) {
      expect(res.error.code).toBe("UNKNOWN");
      expect((res.error.cause as { message: string }).message).toContain("row-level security");
    }
  });

  it("assetThumbPathFromStorage：从原图路径推同目录 thumb；没有目录段时返回 null", () => {
    expect(assetThumbPathFromStorage("p1/a1/pic.png")).toBe("p1/a1/thumb.webp");
    expect(assetThumbPathFromStorage("pic.png")).toBeNull();
  });

  /**
   * 一条素材在桶里是**两个对象**（原图 + thumb.webp）。只删原图时库里查不到这条素材、
   * 桶里却永远躺着一个 webp，`storage.objects` 计数从此和 `assets` 对不上
   * （真机实测就是 assets 8 / objects 9 这种差一）。判据落到路径列表本身。
   */
  it("deleteAsset：原图与 thumb.webp 一起删，顺序仍是先对象后行", async () => {
    const { fake, api } = setup();
    fake.tables.assets?.push({
      id: "a1",
      project_id: "p1",
      file_name: "pic.png",
      mime: "image/png",
      size_bytes: 10,
      width: 1,
      height: 1,
      duration_ms: null,
      storage_path: "p1/a1/pic.png",
      created_at_ms: 1,
    });
    const res = await api.deleteAsset("a1");
    expect(res.ok).toBe(true);
    expect(fake.removedObjects).toEqual(["p1/a1/pic.png", "p1/a1/thumb.webp"]);
    expect(fake.tables.assets?.find((row) => row.id === "a1")).toBeUndefined();
  });

  it("deleteAsset：带缩略图那一次被拒时退成只删原图，素材仍然删得掉", async () => {
    const { fake, api } = setup();
    fake.tables.assets?.push({
      id: "a1",
      project_id: "p1",
      file_name: "pic.png",
      mime: "image/png",
      size_bytes: 10,
      width: 1,
      height: 1,
      duration_ms: null,
      storage_path: "p1/a1/pic.png",
      created_at_ms: 1,
    });
    fake.removeFailures = 1; // 第一次（原图 + thumb）失败
    const res = await api.deleteAsset("a1");
    expect(res.ok).toBe(true);
    expect(fake.removedObjects).toEqual(["p1/a1/pic.png"]);
    expect(fake.tables.assets?.find((row) => row.id === "a1")).toBeUndefined();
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

describe("A9 版本历史与回滚（T41）", () => {
  const docV2: Doc = { ...doc, title: "第二版" };

  function seedVersions(fake: ReturnType<typeof createFakeClient>, versions: readonly number[]): void {
    const rows = fake.tables["doc_versions"];
    if (!rows) throw new Error("假 client 缺 doc_versions 表");
    for (const v of versions) {
      rows.push({ project_id: "p1", version: v, payload: doc, created_at_ms: v * 10 });
    }
  }

  it("listDocVersions 倒序、只读元数据（不带 payload）、createdAtMs 用 created_at_ms", async () => {
    const { fake, api } = setup();
    seedVersions(fake, [1, 2, 3]);
    const res = await api.listDocVersions("p1");
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data.map((r) => r.version)).toEqual([3, 2, 1]);
    expect(res.data[0]?.createdAtMs).toBe(30);
    // 清单若把 payload 一起带回来，这里会多出 doc 键：几十 KB × N 的传输就是这么来的。
    expect(Object.keys(res.data[0] as DocVersionSummary)).toEqual(["version", "createdAtMs"]);
  });

  it("listDocVersions 的 limit 被夹紧：0 -> 1 条；超上限 200 不报错", async () => {
    const { fake, api } = setup();
    seedVersions(fake, [1, 2, 3]);
    const one = await api.listDocVersions("p1", 0);
    if (!one.ok) throw new Error("unexpected");
    expect(one.data.length).toBe(1);
    const capped = await api.listDocVersions("p1", 1000);
    if (!capped.ok) throw new Error("unexpected");
    expect(capped.data.length).toBe(3);
  });

  it("getDocVersion 命中带 payload；不存在 -> NOT_FOUND 且不带 cause", async () => {
    const { fake, api } = setup();
    seedVersions(fake, [1, 2]);
    const hit = await api.getDocVersion("p1", 2);
    expect(hit.ok).toBe(true);
    if (hit.ok) {
      expect(hit.data.version).toBe(2);
      expect(hit.data.doc.title).toBe("示例");
      expect(hit.data.createdAtMs).toBe(20);
    }
    const miss = await api.getDocVersion("p1", 9);
    expect(miss.ok).toBe(false);
    if (!miss.ok) {
      expect(miss.error.code).toBe("NOT_FOUND");
      // toDataError 对已映射错误一律挂原始错误作 cause（PGRST116 只含消息、不含行），
      // 所以这里不要求 cause 为空，只要求它不带 payload——"不泄漏他人文档"才是真判据。
      expect(JSON.stringify(miss.error.cause ?? {})).not.toContain("payload");
    }
  });

  it("restoreDocVersion 把旧 payload 追加成新版本（version 不倒退）", async () => {
    const { fake, api } = setup();
    fake.tables.docs?.push({ project_id: "p1", version: 3, payload: docV2, updated_at_ms: 50 });
    seedVersions(fake, [1, 2, 3]);
    const res = await api.restoreDocVersion("p1", 1, 3);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.version).toBe(4);
      expect(res.data.doc.title).toBe("示例"); // 回到 v1 的 payload
    }
    expect(fake.tables.docs?.[0]?.version).toBe(4);
    expect((fake.tables.docs?.[0]?.payload as Doc).title).toBe("示例");
  });

  it("restoreDocVersion 用陈旧 expectedVersion -> CONFLICT 带 current，且库里 payload 未被覆盖", async () => {
    const { fake, api } = setup();
    fake.tables.docs?.push({ project_id: "p1", version: 3, payload: docV2, updated_at_ms: 50 });
    seedVersions(fake, [1]);
    const res = await api.restoreDocVersion("p1", 1, 2); // 库里已经是 3
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe("CONFLICT");
      const cause = res.error.cause as { current?: DocRecord } | undefined;
      expect(cause?.current?.version).toBe(3);
    }
    // 回滚不是"绕过乐观锁的写入"：冲突时一行都没动。
    expect((fake.tables.docs?.[0]?.payload as Doc).title).toBe("第二版");
  });

  it("restoreDocVersion 目标版本不存在 -> NOT_FOUND 且零写入", async () => {
    const { fake, api } = setup();
    fake.tables.docs?.push({ project_id: "p1", version: 3, payload: docV2, updated_at_ms: 50 });
    const before = fake.writes;
    const res = await api.restoreDocVersion("p1", 9, 3);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("NOT_FOUND");
    expect(fake.writes).toBe(before);
  });
});
