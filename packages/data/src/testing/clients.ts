/**
 * 测试专用：三身份客户端（CHG-035 D3）。**不进产物**（§7，与 fake-supabase 同侧）。
 *
 * - A = 本人（seed `1111…`），B = 外人（seed `2222…`），anon = 不带自定义 JWT。
 * - A/B 用 `signJwt` 自签一个 `sub=<seed uuid>` 的 token 塞进 `Authorization: Bearer`；
 *   `apikey` 仍是合法 anon key（过 Kong），PostgREST 从 Authorization 的 JWT 取 `role`/`sub`。
 *   这与"真实登录用户"发出的请求头形状一致，故能真正走 RLS。
 * - anon：只带 anon key，PostgREST 落到 `anon` 角色（策略 `to authenticated` 全部不命中）。
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { resolveJwtSecret, signJwt } from "./jwt";

/** seed.sql 里固定的两个账号 id（矩阵依赖它们的确切值，勿改）。 */
export const SEED_USER_A = "11111111-1111-1111-1111-111111111111";
export const SEED_USER_B = "22222222-2222-2222-2222-222222222222";

/** A 拥有的项目 / 文档 / 素材的确切 id（seed.sql）。 */
export const SEED_PROJECT_A = "aaaaaaaa-0000-0000-0000-000000000001";
export const SEED_ASSET_A = "bbbbbbbb-0000-0000-0000-000000000001";

/** 一个刻意不存在的 uuid（枚举抗性对比用）。 */
export const NONEXISTENT_ID = "00000000-0000-0000-0000-00000000000f";

export type Identity = "A" | "B" | "anon";

export type ClientEnv = {
  readonly url: string;
  readonly anonKey: string;
  readonly jwtSecret: string;
};

/** 从环境拼出 ClientEnv：URL / anon key / JWT secret 都有本地栈默认值。 */
export function envFromProcess(): ClientEnv {
  return {
    url: process.env.SUPABASE_URL ?? "http://127.0.0.1:54321",
    anonKey: process.env.SUPABASE_ANON_KEY ?? "",
    jwtSecret: resolveJwtSecret(),
  };
}

function clientWithToken(env: ClientEnv, sub: string): SupabaseClient {
  // exp 设很久以后，避免测试期间过期。
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const jwt = signJwt({ sub, role: "authenticated", aud: "authenticated", exp }, env.jwtSecret);
  return createClient(env.url, env.anonKey, {
    global: { headers: { Authorization: `Bearer ${jwt}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** 构造指定身份的客户端。anon 不带自定义 JWT，走匿名角色。 */
export function createIdentityClient(env: ClientEnv, who: Identity): SupabaseClient {
  if (who === "anon") {
    return createClient(env.url, env.anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  }
  return clientWithToken(env, who === "A" ? SEED_USER_A : SEED_USER_B);
}
