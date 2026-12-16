// T36b：assets 覆盖上传（storage.objects 的 update 策略，0007）。
//
// 为什么单开一条：rls.matrix 的契约是「必须先 db reset」，它连跑两次必红（素材已就绪 -> CONFLICT），
// 所以不能拿矩阵的可重复性来证明 0007。这里只证产品行为两件事：
//  ① A 覆盖自己路径的对象必须成功 —— 0007 之前这里必 403（new row violates RLS，upsert 走 UPDATE）；
//  ② B 覆盖 A 的对象必须被拒 —— 证明 update 策略不是「一律放行」。
//
// 路径用独立文件名，避免与矩阵的 pixel.png 抢同一个对象。
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createIdentityClient, envFromProcess, SEED_ASSET_A, SEED_PROJECT_A } from "./testing/clients";

const run = process.env.SUPABASE_INTEGRATION === "1";
const env = envFromProcess();
const BUCKET = "assets";
const PATH = `${SEED_PROJECT_A}/${SEED_ASSET_A}/overwrite-probe.png`;

describe.runIf(run)("T36b assets 覆盖上传（0007 update 策略）", () => {
  let a!: SupabaseClient;
  let b!: SupabaseClient;

  beforeAll(() => {
    expect(env.anonKey, "SUPABASE_ANON_KEY 必须设置才能跑真库").not.toBe("");
    a = createIdentityClient(env, "A");
    b = createIdentityClient(env, "B");
  });

  afterAll(async () => {
    await a.storage.from(BUCKET).remove([PATH]);
  });

  it("A 覆盖自己的对象：update 策略放行（0007 之前必 403）", async () => {
    const first = await a.storage.from(BUCKET).upload(PATH, new Uint8Array([1, 2, 3]), {
      contentType: "image/png",
      upsert: true,
    });
    // 首次可能是 insert（对象不存在）也可能是 update（上一轮残留），两条路径都合法
    expect(first.error, `首次上传失败：${JSON.stringify(first.error)}`).toBeNull();

    const second = await a.storage.from(BUCKET).upload(PATH, new Uint8Array([4, 5, 6]), {
      contentType: "image/png",
      upsert: true,
    });
    expect(second.error, "覆盖自己被拒：0007 的 update 策略没生效").toBeNull();
  });

  it("B 覆盖 A 的对象：被拒（策略不是一律放行）", async () => {
    // 先确保对象存在，否则这一格退化成「insert 被拒」，证不到 update 策略的边界
    const seeded = await a.storage.from(BUCKET).upload(PATH, new Uint8Array([9]), {
      contentType: "image/png",
      upsert: true,
    });
    expect(seeded.error, "前置：A 必须先把这个对象立起来").toBeNull();

    const res = await b.storage.from(BUCKET).upload(PATH, new Uint8Array([7]), {
      contentType: "image/png",
      upsert: true,
    });
    const err = res.error as unknown as { statusCode?: string; code?: string } | null;
    expect(err, "B 覆盖 A 的对象必须报错").not.toBeNull();
    expect(`${err?.statusCode ?? ""}/${err?.code ?? ""}`).toMatch(/403|AccessDenied/);
  });
});
