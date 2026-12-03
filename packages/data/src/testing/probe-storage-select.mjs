// M6.3 破坏验证探针（可复跑）。`.mjs` 在 `src/testing/` 下：不进 vite lib 产物（入口是
// src/index.ts，不 import 本文件），不进 index 导出，也不被 tsc 类型检查（未开 allowJs）。
//
// 目的：证明 storage 的 S3（A 给自己对象签 URL）确实依赖 `assets_obj_select` 策略，
//   而不是因为策略被写成"谁都拒"。这是 S2/S3 成对断言的反向控制。
//
// 之所以独立成探针、不塞进 rls.matrix.test.ts：assets_obj_select 是 Supabase storage
//   上传路径的内部前置依赖，drop 后连矩阵 beforeAll 里"A 上传 fixture 对象"都会失败 →
//   整套 skip，到不了 S3。故这里先把对象建好（完好策略下），再 drop、只对"签自己对象"
//   这一个动作复现失败。
//
// 本文件自带一段最小 JWT 自签（与 jwt.ts 同逻辑），因为 .mjs 由 node 直接跑、不经构建，
//   无法 import 仓库里的 .ts。逻辑刻意保持等价：HS256 + `{sub,role,aud,exp}`。
//
// 用法（本地栈在跑时；变量名从 `npx supabase status -o env` 映射）：
//   export SUPABASE_URL="http://127.0.0.1:54321"
//   export SUPABASE_ANON_KEY="$(npx supabase status -o env | grep '^ANON_KEY='  | cut -d= -f2- | tr -d '\"')"
//   export SUPABASE_JWT_SECRET="$(npx supabase status -o env | grep '^JWT_SECRET=' | cut -d= -f2- | tr -d '\"')"
//   export DB_URL="$(npx supabase status -o env | grep '^DB_URL=' | cut -d= -f2- | tr -d '\"')"
//
//   node packages/data/src/testing/probe-storage-select.mjs seed     # ① 建对象+签自己（期望 upload ok / url-ok / GET 200）
//   psql "$DB_URL" -c "drop policy assets_obj_select on storage.objects"
//   node packages/data/src/testing/probe-storage-select.mjs sign     # ② 仅签自己（期望 ERR(404) Object not found）
//   npx supabase db reset                                           # ③ 恢复策略（不改迁移文件）
//   node packages/data/src/testing/probe-storage-select.mjs seed     # ④ 期望重新 url-ok / GET 200
//
// 期望输出汇总：
//   正常态  ：A 签自己的对象 → signed url-ok，GET 200
//   drop 后 ：A 签自己的对象 → ERR(404) Object not found（对象在 MinIO 里，但读不到 storage.objects 行）
//   reset 后：恢复 200
import { createHmac } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const url = process.env.SUPABASE_URL;
const anon = process.env.SUPABASE_ANON_KEY;
const secret = process.env.SUPABASE_JWT_SECRET ?? "super-secret-jwt-token-with-at-least-32-characters-long";
if (process.env.SUPABASE_JWT_SECRET === undefined) {
  console.warn("[rls] 使用默认本地 JWT secret，如非本地栈请显式设置 SUPABASE_JWT_SECRET");
}

const USER_A = "11111111-1111-1111-1111-111111111111"; // seed a@local.test
const BUCKET = "assets";
// 归属 A 项目（路径首段 = SEED_PROJECT_A）的一个专用对象，矩阵/探针都用它验"按归属可读"。
const OWNED_PATH = "aaaaaaaa-0000-0000-0000-000000000001/dddddddd-0000-0000-0000-000000000001/own.png";

function signedJwt() {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({ sub: USER_A, role: "authenticated", aud: "authenticated", exp })).toString("base64url");
  const sig = createHmac("sha256", secret).update(`${header}.${payload}`).digest("base64url");
  return `${header}.${payload}.${sig}`;
}

function clientA() {
  return createClient(url, anon, {
    global: { headers: { Authorization: `Bearer ${signedJwt()}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

const mode = process.argv[2];
if (mode === "seed") {
  const up = await clientA().storage.from(BUCKET).upload(OWNED_PATH, new Uint8Array([7, 7]), {
    contentType: "image/png",
    upsert: true,
  });
  console.log("seed upload:", up.error ? `ERR ${up.error.message}` : "ok");
} else if (mode !== "sign") {
  console.error('用法: node probe-storage-select.mjs [seed|sign]');
  process.exit(2);
}

const res = await clientA().storage.from(BUCKET).createSignedUrl(OWNED_PATH, 60);
console.log(
  mode,
  "signed:",
  res.error ? `ERR(${res.error.statusCode}) ${res.error.message}` : res.data ? `url-ok len=${res.data.signedUrl.length}` : "null",
);
if (res.data) {
  const got = await fetch(res.data.signedUrl);
  console.log(mode, "GET:", got.status);
}
