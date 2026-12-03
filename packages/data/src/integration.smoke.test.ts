// 真库冒烟（CHG-033 §10.2）。默认 skip：CI 无库时不红。
// 跑法（本地栈在跑时）：SUPABASE_INTEGRATION=1 [SUPABASE_URL=... SUPABASE_ANON_KEY=...] pnpm --filter @repo/data test
//
// 与 api.test.ts（内存假 client）互补：假 client 证明"逻辑对"，这里证明"契约对得上真库"——
// 尤其假 client 不校验 NOT NULL，createProject 的 owner_id（S1）这类缺陷只有真库才暴露。
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Doc } from "@repo/schema";
import type { DataApi } from "./api";
import { createDataApi } from "./create-data-api";

const run = process.env.SUPABASE_INTEGRATION === "1";
const url = process.env.SUPABASE_URL ?? "http://127.0.0.1:54321";
const anonKey = process.env.SUPABASE_ANON_KEY ?? "";
const BUCKET = "assets";

const doc: Doc = {
  version: 1,
  id: "doc_smoke",
  title: "冒烟",
  canvas: { width: 1920, height: 1080, background: "#FFFFFF", fps: 30 },
  scenes: [
    { id: "scene_1", name: "开场", duration: 5000, background: "#FFFFFF", elements: [], audio: [], animations: [] },
  ],
};

type OwnerRow = { readonly owner_id: string | null; readonly canvas: { width: number; height: number } };

describe.runIf(run)("integration smoke", () => {
  let client: SupabaseClient;
  let api: DataApi;
  let userId: string;
  const createdProjectIds: string[] = [];
  const createdAssetIds: string[] = [];

  beforeAll(async () => {
    expect(anonKey, "SUPABASE_ANON_KEY 必须设置才能跑真库冒烟").not.toBe("");
    client = createClient(url, anonKey);
    // 本地栈默认关闭邮箱确认：signUp 直接给出 session；若已存在则改走密码登录。
    const email = `smoke_${Date.now()}_${Math.random().toString(36).slice(2)}@example.test`;
    const password = "Smoke_test_123";
    const up = await client.auth.signUp({ email, password });
    let session = up.data.session;
    if (!session) {
      const inRes = await client.auth.signInWithPassword({ email, password });
      session = inRes.data.session;
    }
    expect(session, "必须拿到认证会话，否则 auth.uid() 为 null").not.toBeNull();
    const me = await client.auth.getUser();
    userId = me.data.user?.id ?? "";
    expect(userId).not.toBe("");
    // 认证后的 client 会自动带 Authorization，createDataApi 复用同一个 client。
    // 真库要真实墙钟（签名 URL 过期依赖它）；A4 门禁只约束实现代码，不含测试。
    api = createDataApi({ client, now: () => Date.now() });
  });

  afterAll(async () => {
    // 尽力清理，不因清理失败让断言变红。
    for (const id of createdAssetIds) {
      await api.deleteAsset(id).catch(() => undefined);
    }
    await client?.auth.signOut().catch(() => undefined);
  });

  it("S1 createProject：owner_id 由 auth.uid() 默认落库、canvas 默认 1920x1080", async () => {
    const res = await api.createProject({ name: "smoke" });
    expect(res.ok, `createProject 应成功（owner_id 未落对时会 23502）`).toBe(true);
    if (!res.ok) return;
    const pid = res.data.id;
    createdProjectIds.push(pid);

    expect(res.data.canvas).toEqual({ width: 1920, height: 1080 });

    // Project 契约不暴露 owner_id，直接读原始行验证。
    const raw = await client.from("projects").select("owner_id, canvas").eq("id", pid).single();
    expect(raw.error).toBeNull();
    const row = raw.data as unknown as OwnerRow;
    expect(row.owner_id, "owner_id 非空（等于当前用户）").toBe(userId);
    expect(row.owner_id).not.toBeNull();
  });

  it("S2 首次 saveDoc：version=1，getDoc 读回同一份文档", async () => {
    const proj = await api.createProject({ name: "smoke-doc" });
    expect(proj.ok).toBe(true);
    if (!proj.ok) return;
    const pid = proj.data.id;
    createdProjectIds.push(pid);

    const saved = await api.saveDoc(pid, doc, 0);
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    expect(saved.data.version).toBe(1);

    const read = await api.getDoc(pid);
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    // 真库 payload 是 jsonb，键序会与写入时的 JS 对象不同；用结构相等（toEqual）判定"同一份文档"。
    expect(read.data.doc).toEqual(doc);
  });

  it("S3 同版本再存：CONFLICT 且 cause.current.version=1", async () => {
    const proj = await api.createProject({ name: "smoke-conflict" });
    if (!proj.ok) throw new Error("前置建项目失败");
    const pid = proj.data.id;
    createdProjectIds.push(pid);

    const first = await api.saveDoc(pid, doc, 0);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.data.version).toBe(1);

    // 库里当前 version=1；再用陈旧 expected=0 存 → update … eq(version,0) 命中 0 行 → CONFLICT。
    const stale = await api.saveDoc(pid, doc, 0);
    expect(stale.ok).toBe(false);
    if (!stale.ok) {
      expect(stale.error.code).toBe("CONFLICT");
      const current = (stale.error.cause as { current?: { version?: number } })?.current;
      expect(current?.version).toBe(1);
    }
  });

  it("S4 两段式上传：commit 后宽高时长为传入值", async () => {
    const proj = await api.createProject({ name: "smoke-asset" });
    if (!proj.ok) throw new Error("前置建项目失败");
    const pid = proj.data.id;
    createdProjectIds.push(pid);

    const begun = await api.beginAssetUpload({
      projectId: pid,
      fileName: "pixel.png",
      mimeType: "image/png",
      byteSize: 1024,
    });
    expect(begun.ok).toBe(true);
    if (!begun.ok) return;
    const assetId = begun.data.assetId;
    createdAssetIds.push(assetId);
    const path = `${pid}/${assetId}/pixel.png`;

    // 真上传一小段字节，令 storage 对象存在（S5 要验证删除后对象消失）。
    const up = await client.storage.from(BUCKET).upload(path, new Uint8Array([1, 2, 3, 4]), {
      contentType: "image/png",
    });
    expect(up.error).toBeNull();

    const committed = await api.commitAssetUpload(assetId, { width: 800, height: 600, durationMs: 5000 });
    expect(committed.ok).toBe(true);
    if (!committed.ok) return;
    expect(committed.data.width).toBe(800);
    expect(committed.data.height).toBe(600);
    expect(committed.data.durationMs).toBe(5000);
  });

  it("S5 deleteAsset：行消失，storage 对象也消失", async () => {
    const proj = await api.createProject({ name: "smoke-del" });
    if (!proj.ok) throw new Error("前置建项目失败");
    const pid = proj.data.id;
    createdProjectIds.push(pid);

    const begun = await api.beginAssetUpload({
      projectId: pid,
      fileName: "gone.png",
      mimeType: "image/png",
      byteSize: 8,
    });
    if (!begun.ok) throw new Error("begin 失败");
    const assetId = begun.data.assetId;
    const path = `${pid}/${assetId}/gone.png`;
    await client.storage.from(BUCKET).upload(path, new Uint8Array([9, 9]), { contentType: "image/png" });
    const committed = await api.commitAssetUpload(assetId, { width: 10, height: 10 });
    if (!committed.ok) throw new Error("commit 失败");

    const del = await api.deleteAsset(assetId);
    expect(del.ok).toBe(true);

    // 行没了：getAsset 走 .single() 得 0 行 -> NOT_FOUND。
    const after = await api.getAsset(assetId);
    expect(after.ok).toBe(false);
    if (!after.ok) expect(after.error.code).toBe("NOT_FOUND");

    // 对象没了：对它换签名 URL 应返错。
    const signed = await client.storage.from(BUCKET).createSignedUrl(path, 60);
    expect(signed.error, "删对象后 createSignedUrl 应对该路径返错").not.toBeNull();
  });
});
