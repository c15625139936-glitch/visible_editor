// RLS 越权矩阵（CHG-035 / T25）。默认 skip：CI 无库时不红。
// 跑法：npx supabase db reset && SUPABASE_INTEGRATION=1 [SUPABASE_URL=.. SUPABASE_ANON_KEY=.. SUPABASE_JWT_SECRET=..] pnpm --filter @repo/data test
//
// 交叉验收 T06 的策略 × T23 的方法：每条策略都要有"外人进来被挡住、且拒绝方式正确"的用例。
// 断言只认码相等（NOT_FOUND / UNAUTHORIZED / …），绝不用“有没有报错 / 会不会抛”作断言（D4 / 10 指南第四条）。
import type { Doc } from "@repo/schema";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DataApi } from "./api";
import { createDataApi } from "./create-data-api";
import type { Identity } from "./testing/clients";
import {
  createIdentityClient,
  envFromProcess,
  NONEXISTENT_ID,
  SEED_ASSET_A,
  SEED_PROJECT_A,
} from "./testing/clients";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { DataResult } from "./errors";

const run = process.env.SUPABASE_INTEGRATION === "1";
const BUCKET = "assets";
const env = envFromProcess();

const doc: Doc = {
  version: 1,
  id: "doc_rls",
  title: "越权",
  canvas: { width: 1920, height: 1080, background: "#FFFFFF", fps: 30 },
  scenes: [
    { id: "scene_1", name: "开场", duration: 5000, background: "#FFFFFF", elements: [], audio: [], animations: [] },
  ],
};

/** 把 DataResult 归一成可比较的码：成功是 "ok"，失败是 error.code。 */
function codeOf<T>(res: DataResult<T>): string {
  return res.ok ? "ok" : res.error.code;
}

type Cell = { readonly cell: string; readonly expected: string; readonly actual: string };
const cells: Cell[] = [];
function record(cell: string, expected: string, actual: string): void {
  cells.push({ cell, expected, actual });
}

describe.runIf(run)("RLS 越权矩阵", () => {
  const clients = {} as Record<Identity, SupabaseClient>;
  const apis = {} as Record<Identity, DataApi>;

  beforeAll(async () => {
    expect(env.anonKey, "SUPABASE_ANON_KEY 必须设置才能跑矩阵").not.toBe("");
    for (const who of ["A", "B", "anon"] as const) {
      const client = createIdentityClient(env, who);
      clients[who] = client;
      apis[who] = createDataApi({ client, now: () => Date.now() });
    }
    // 身份自检：A 能读到自己那个 seed 项目（拿不到说明 JWT 注入没生效，整套红得没意义）。
    const selfCheck = await apis.A.getProject(SEED_PROJECT_A);
    expect(selfCheck.ok, "A 身份必须生效，否则矩阵无法区分本人/外人").toBe(true);

    // 让 seed 素材 bbbb…1 变"就绪"并具备真实 storage 对象：
    // 0002 给 assets 加了 ready_at_ms（seed 未写→null），且 storage.objects 为空。
    // 矩阵的 get/list/url/delete 需要一个"就绪且可下载"的素材，这里以 A 身份补齐（不改 seed 文件）。
    const obj = await clients.A.storage.from(BUCKET).upload(`${SEED_PROJECT_A}/${SEED_ASSET_A}/pixel.png`, new Uint8Array([1, 2, 3, 4]), {
      contentType: "image/png",
      upsert: true,
    });
    expect(obj.error, "A 上传自己的对象应成功").toBeNull();
    const committed = await apis.A.commitAssetUpload(SEED_ASSET_A, { width: 1, height: 1 });
    expect(committed.ok, "A 应能把 seed 素材置为就绪").toBe(true);
  });

  afterAll(() => {
    // eslint-disable-next-line no-console
    console.table(cells);
  });

  // 逐格断言辅助：expected 支持 "ok" 或单个码或码集合（歧义格首轮用集合，跑通后收紧为单值）。
  async function cell<T>(
    格子: string,
    期望: string,
    action: () => Promise<DataResult<T>>,
    allowed: readonly string[],
  ): Promise<void> {
    const res = await action();
    const actual = codeOf(res);
    record(格子, 期望, actual);
    expect(allowed, `格子 ${格子}`).toContain(actual);
  }

  // ---- 1 listProjects ----
  it("1-A listProjects：本人 ok 且含 aaaa1", async () => {
    const res = await apis.A.listProjects();
    record("1/A", "ok(含aaaa1)", codeOf(res));
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.data.some((p) => p.id === SEED_PROJECT_A)).toBe(true);
  });
  it("1-B listProjects：外人 ok 但空数组（不是 NF）", async () => {
    const res = await apis.B.listProjects();
    record("1/B", "ok(空)", codeOf(res));
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.data).toHaveLength(0);
  });
  it("1-anon listProjects：匿名 ok 空数组", async () => {
    const res = await apis.anon.listProjects();
    record("1/anon", "ok(空)", codeOf(res));
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.data).toHaveLength(0);
  });

  // ---- 2 getProject ----
  it("2-A getProject(aaaa1)：本人 ok", async () => {
    await cell("2/A", "ok", () => apis.A.getProject(SEED_PROJECT_A), ["ok"]);
  });
  it("2-B getProject(aaaa1)：外人 NOT_FOUND", async () => {
    await cell("2/B", "NOT_FOUND", () => apis.B.getProject(SEED_PROJECT_A), ["NOT_FOUND"]);
  });
  it("2-anon getProject(aaaa1)：匿名拒绝", async () => {
    await cell("2/anon", "NOT_FOUND", () => apis.anon.getProject(SEED_PROJECT_A), ["NOT_FOUND"]);
  });

  // ---- 3 createProject ----
  it("3-A createProject：本人 ok", async () => {
    await cell("3/A", "ok", () => apis.A.createProject({ name: "A-new" }), ["ok"]);
  });
  it("3-B createProject：外人建自己的 ok", async () => {
    await cell("3/B", "ok", () => apis.B.createProject({ name: "B-new" }), ["ok"]);
  });
  it("3-anon createProject：匿名 UA", async () => {
    await cell("3/anon", "UNAUTHORIZED", () => apis.anon.createProject({ name: "anon-new" }), ["UNAUTHORIZED"]);
  });

  // ---- 4 updateProjectSettings ----
  it("4-A updateProjectSettings(aaaa1)：本人 ok", async () => {
    await cell("4/A", "ok", () => apis.A.updateProjectSettings(SEED_PROJECT_A, { name: "A-renamed" }), ["ok"]);
  });
  it("4-B updateProjectSettings(aaaa1)：外人 NOT_FOUND", async () => {
    await cell("4/B", "NOT_FOUND", () => apis.B.updateProjectSettings(SEED_PROJECT_A, { name: "hijack" }), ["NOT_FOUND"]);
  });
  it("4-anon updateProjectSettings(aaaa1)：匿名拒绝", async () => {
    await cell("4/anon", "NOT_FOUND", () => apis.anon.updateProjectSettings(SEED_PROJECT_A, { name: "hijack" }), ["NOT_FOUND"]);
  });

  // ---- 5 getDoc ----
  it("5-A getDoc(aaaa1)：本人 ok", async () => {
    await cell("5/A", "ok", () => apis.A.getDoc(SEED_PROJECT_A), ["ok"]);
  });
  it("5-B getDoc(aaaa1)：外人 NOT_FOUND", async () => {
    await cell("5/B", "NOT_FOUND", () => apis.B.getDoc(SEED_PROJECT_A), ["NOT_FOUND"]);
  });
  it("5-anon getDoc(aaaa1)：匿名拒绝", async () => {
    await cell("5/anon", "NOT_FOUND", () => apis.anon.getDoc(SEED_PROJECT_A), ["NOT_FOUND"]);
  });

  // ---- 6 saveDoc ----
  it("6-A saveDoc(aaaa1,expected=1)：本人 ok，版本推进到 2", async () => {
    const res = await apis.A.saveDoc(SEED_PROJECT_A, doc, 1);
    record("6/A", "ok", codeOf(res));
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.data.version).toBe(2);
  });
  it("6-B saveDoc(aaaa1)：外人 NOT_FOUND（绝非 CONFLICT，见 M4）", async () => {
    await cell("6/B", "NOT_FOUND", () => apis.B.saveDoc(SEED_PROJECT_A, doc, 1), ["NOT_FOUND"]);
  });
  it("6-anon saveDoc(aaaa1)：匿名拒绝", async () => {
    await cell("6/anon", "NOT_FOUND", () => apis.anon.saveDoc(SEED_PROJECT_A, doc, 1), ["NOT_FOUND"]);
  });

  // ---- 7 listAssets ----
  it("7-A listAssets(aaaa1)：本人 ok 含 bbbb1", async () => {
    const res = await apis.A.listAssets(SEED_PROJECT_A);
    record("7/A", "ok(含bbbb1)", codeOf(res));
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.data.some((a) => a.id === SEED_ASSET_A)).toBe(true);
  });
  it("7-B listAssets(aaaa1)：外人 ok 空数组", async () => {
    const res = await apis.B.listAssets(SEED_PROJECT_A);
    record("7/B", "ok(空)", codeOf(res));
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.data).toHaveLength(0);
  });
  it("7-anon listAssets(aaaa1)：匿名 ok 空数组", async () => {
    const res = await apis.anon.listAssets(SEED_PROJECT_A);
    record("7/anon", "ok(空)", codeOf(res));
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.data).toHaveLength(0);
  });

  // ---- 8 getAsset ----
  it("8-A getAsset(bbbb1)：本人 ok", async () => {
    await cell("8/A", "ok", () => apis.A.getAsset(SEED_ASSET_A), ["ok"]);
  });
  it("8-B getAsset(bbbb1)：外人 NOT_FOUND", async () => {
    await cell("8/B", "NOT_FOUND", () => apis.B.getAsset(SEED_ASSET_A), ["NOT_FOUND"]);
  });
  it("8-anon getAsset(bbbb1)：匿名拒绝", async () => {
    await cell("8/anon", "NOT_FOUND", () => apis.anon.getAsset(SEED_ASSET_A), ["NOT_FOUND"]);
  });

  // ---- 9 getAssetUrl ----
  it("9-A getAssetUrl(bbbb1)：本人 ok 且返回 url", async () => {
    const res = await apis.A.getAssetUrl(SEED_ASSET_A);
    record("9/A", "ok", codeOf(res));
    expect(res.ok).toBe(true);
    if (res.ok) expect(typeof res.data.url).toBe("string");
  });
  it("9-B getAssetUrl(bbbb1)：外人 NOT_FOUND", async () => {
    await cell("9/B", "NOT_FOUND", () => apis.B.getAssetUrl(SEED_ASSET_A), ["NOT_FOUND"]);
  });
  it("9-anon getAssetUrl(bbbb1)：匿名拒绝", async () => {
    await cell("9/anon", "NOT_FOUND", () => apis.anon.getAssetUrl(SEED_ASSET_A), ["NOT_FOUND"]);
  });

  // ---- 10 beginAssetUpload ----
  it("10-A beginAssetUpload(aaaa1)：本人 ok", async () => {
    await cell("10/A", "ok", () => apis.A.beginAssetUpload({ projectId: SEED_PROJECT_A, fileName: "n.png", mimeType: "image/png", byteSize: 4 }), ["ok"]);
  });
  it("10-B beginAssetUpload(aaaa1)：外人被 RLS 挡插入", async () => {
    await cell("10/B", "UNAUTHORIZED", () => apis.B.beginAssetUpload({ projectId: SEED_PROJECT_A, fileName: "n.png", mimeType: "image/png", byteSize: 4 }), ["UNAUTHORIZED"]);
  });
  it("10-anon beginAssetUpload(aaaa1)：匿名 UA", async () => {
    await cell("10/anon", "UNAUTHORIZED", () => apis.anon.beginAssetUpload({ projectId: SEED_PROJECT_A, fileName: "n.png", mimeType: "image/png", byteSize: 4 }), ["UNAUTHORIZED"]);
  });

  // ---- 11 commitAssetUpload ----
  it("11-A commitAssetUpload：本人对新 pending 素材 ok", async () => {
    const begun = await apis.A.beginAssetUpload({ projectId: SEED_PROJECT_A, fileName: "c.png", mimeType: "image/png", byteSize: 4 });
    expect(begun.ok).toBe(true);
    if (!begun.ok) return;
    const res = await apis.A.commitAssetUpload(begun.data.assetId, { width: 10, height: 10 });
    record("11/A", "ok", codeOf(res));
    expect(res.ok).toBe(true);
  });
  it("11-B commitAssetUpload(bbbb1)：外人 NOT_FOUND", async () => {
    await cell("11/B", "NOT_FOUND", () => apis.B.commitAssetUpload(SEED_ASSET_A, { width: 1, height: 1 }), ["NOT_FOUND"]);
  });
  it("11-anon commitAssetUpload(bbbb1)：匿名拒绝", async () => {
    await cell("11/anon", "NOT_FOUND", () => apis.anon.commitAssetUpload(SEED_ASSET_A, { width: 1, height: 1 }), ["NOT_FOUND"]);
  });

  // ---- M3 枚举抗性（外人 B：真实 id 与不存在 id 必须同码）----
  describe("M3 枚举抗性", () => {
    const pairs: ReadonlyArray<readonly [string, (api: DataApi, id: string) => Promise<DataResult<unknown>>]> = [
      ["getProject", (a, id) => a.getProject(id)],
      ["getDoc", (a, id) => a.getDoc(id)],
      ["getAsset", (a, id) => a.getAsset(id)],
      ["getAssetUrl", (a, id) => a.getAssetUrl(id)],
      ["commitAssetUpload", (a, id) => a.commitAssetUpload(id, { width: 1, height: 1 })],
      ["deleteAsset", (a, id) => a.deleteAsset(id)],
    ];
    for (const [name, fn] of pairs) {
      it(`B.${name}：存在 vs 不存在同码`, async () => {
        const real = codeOf(await fn(apis.B, name === "getProject" || name === "getDoc" ? SEED_PROJECT_A : SEED_ASSET_A));
        const fake = codeOf(await fn(apis.B, NONEXISTENT_ID));
        record(`M3/${name}`, "same", `${real}==${fake}`);
        expect(real).toBe(fake);
      });
    }
  });

  // ---- M4 saveDoc 越权三条显式断言 ----
  it("M4 saveDoc 越权：!ok / NOT_FOUND / cause undefined", async () => {
    const r = await apis.B.saveDoc(SEED_PROJECT_A, doc, 1);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe("NOT_FOUND");
      expect(r.error.cause).toBeUndefined();
    }
  });

  // ---- M5 storage 三条（成对）----
  describe("M5 storage 越权", () => {
    const ownedPath = `${SEED_PROJECT_A}/dddddddd-0000-0000-0000-000000000001/own.png`;
    beforeAll(async () => {
      const up = await clients.A.storage.from(BUCKET).upload(ownedPath, new Uint8Array([7, 7]), { contentType: "image/png", upsert: true });
      expect(up.error, "A 上传自有对象作为 S2/S3 靶子").toBeNull();
    });
    it("S1：B 向 A 的项目路径 PUT → 被拒（403）", async () => {
      const res = await clients.B.storage.from(BUCKET).upload(`${SEED_PROJECT_A}/eeeeeeee-0000-0000-0000-000000000001/x.png`, new Uint8Array([1]), { contentType: "image/png" });
      record("S1", "403", res.error ? String(res.error.statusCode ?? res.error.message) : "ok");
      expect(res.error, "外人向他人路径上传必须被拒").not.toBeNull();
      if (res.error) expect(String(res.error.statusCode ?? res.error.message)).toMatch(/403|row-level security/);
    });
    it("S2：B 对 A 的对象 createSignedUrl → 拒绝", async () => {
      const res = await clients.B.storage.from(BUCKET).createSignedUrl(ownedPath, 60);
      record("S2", "reject", res.error ? String(res.error.statusCode ?? res.error.message) : "ok");
      expect(res.error, "外人签他人对象必须被拒").not.toBeNull();
    });
    it("S3：A 对自己对象 createSignedUrl → GET 200（证明 S2 非'一律拒'）", async () => {
      const res = await clients.A.storage.from(BUCKET).createSignedUrl(ownedPath, 60);
      record("S3", "200", res.error ? String(res.error.statusCode ?? res.error.message) : "ok");
      expect(res.error).toBeNull();
      if (res.data) {
        const got = await fetch(res.data.signedUrl);
        expect(got.status).toBe(200);
      }
    });
  });

  // ---- 12 deleteAsset（放最后，A 删掉 bbbb1；B/anon 先跑证明无副作用）----
  it("12-B deleteAsset(bbbb1)：外人 NOT_FOUND，且 A 回查仍在", async () => {
    const res = await apis.B.deleteAsset(SEED_ASSET_A);
    record("12/B", "NOT_FOUND", codeOf(res));
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("NOT_FOUND");
    const still = await apis.A.getAsset(SEED_ASSET_A);
    expect(still.ok, "外人删不动，A 的素材应仍在").toBe(true);
  });
  it("12-anon deleteAsset(bbbb1)：匿名拒绝", async () => {
    await cell("12/anon", "NOT_FOUND", () => apis.anon.deleteAsset(SEED_ASSET_A), ["NOT_FOUND"]);
  });
  it("12-A deleteAsset(bbbb1)：本人 ok（收尾真删）", async () => {
    await cell("12/A", "ok", () => apis.A.deleteAsset(SEED_ASSET_A), ["ok"]);
  });
});
