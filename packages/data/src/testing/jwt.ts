/**
 * 测试专用：用 node 的 `crypto` 自签 HS256 JWT（CHG-035 D2）。**不进产物、不引库**（不装 jose）。
 *
 * 为什么自签：seed 用户的 `encrypted_password` 是占位 `'x'`，`signInWithPassword` 必然失败。
 * 越权矩阵要的是"我就是这个人"的确定性身份，自签一个带 `sub` 的 JWT 即可，绕过整条登录流程。
 *
 * payload 固定为 `{ sub, role: "authenticated", aud: "authenticated", exp }`：
 * `role` 让 PostgREST 落到 `authenticated`（与真实登录态一致），`sub` 决定 `auth.uid()`。
 */
import { createHmac } from "node:crypto";

export type JwtClaims = {
  readonly sub: string;
  readonly role: string;
  readonly aud: string;
  /** 过期时间，单位「秒」（JWT 规范用秒，不是毫秒）。 */
  readonly exp: number;
};

function b64urlJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

/** 用 HS256 + secret 签一个紧凑序列 `header.payload.signature`。 */
export function signJwt(claims: JwtClaims, secret: string): string {
  const header = b64urlJson({ alg: "HS256", typ: "JWT" });
  const payload = b64urlJson(claims);
  const unsigned = `${header}.${payload}`;
  const signature = createHmac("sha256", secret).update(unsigned).digest("base64url");
  return `${unsigned}.${signature}`;
}

/** supabase init 未改过的本地默认 JWT secret（仅适用于本地栈）。 */
const DEFAULT_LOCAL_JWT_SECRET = "super-secret-jwt-token-with-at-least-32-characters-long";

/**
 * 读 `SUPABASE_JWT_SECRET`；未设时回退到本地默认值，但会 `console.warn`。
 * 静默兜底最阴的坑：对着非默认实例跑，会用错密钥签出一个“看起来合法、实际验不过”
 * 的 JWT，失败信息指向 RLS 策略，而真因是密钥——所以兜底必须可见。
 */
export function resolveJwtSecret(): string {
  const fromEnv = process.env.SUPABASE_JWT_SECRET;
  if (fromEnv !== undefined && fromEnv !== "") return fromEnv;
  console.warn("[rls] 使用默认本地 JWT secret，如非本地栈请显式设置 SUPABASE_JWT_SECRET");
  return DEFAULT_LOCAL_JWT_SECRET;
}
