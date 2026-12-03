#!/usr/bin/env bash
# T06 越权实测脚本（16 号派发书 §8 F5/F6）。本地运维脚本，可复跑。
# 前提：`supabase start` 已就绪、`supabase db reset` 已灌入 seed.sql。
# 身份模拟：psql 直连用 `set local role authenticated` + request.jwt.claims，
# 绝不用 service_role 跑断言——超级用户/service_role 下 RLS 不生效，断言会全假阳性（D8）。
#
# 注意：本文件出现字面量 service_role 仅作为 F7 反证（证明 grep 模式真的会命中），
# 不代表这里调用它；真正的拒绝面在 packages/apps/e2e，那里必须为空。
set -uo pipefail

ENVLINE="$(npx --yes supabase status -o env 2>/dev/null)"
DB_URL="$(printf '%s\n' "$ENVLINE"   | sed -n 's/^DB_URL=//p'        | tr -d '"')"
API_URL="$(printf '%s\n' "$ENVLINE"  | sed -n 's/^API_URL=//p'       | tr -d '"')"
ANON_KEY="$(printf '%s\n' "$ENVLINE" | sed -n 's/^ANON_KEY=//p'      | tr -d '"')"
JWT_SECRET="$(printf '%s\n' "$ENVLINE" | sed -n 's/^JWT_SECRET=//p'  | tr -d '"')"

A="11111111-1111-1111-1111-111111111111"
B="22222222-2222-2222-2222-222222222222"
PROJ_A="aaaaaaaa-0000-0000-0000-000000000001"
ASSET_A="bbbbbbbb-0000-0000-0000-000000000001"
OTHER="cccccccc-0000-0000-0000-000000000099"

# 以某身份(sub)跑一段事务 SQL；结尾 rollback，不落库。
as_user() { # $1=sub 其余=SQL
  local sub="$1"; shift
  psql "$DB_URL" -qAt <<SQL
begin;
set local role authenticated;
set local request.jwt.claims = '{"sub":"${sub}","role":"authenticated"}';
$*
rollback;
SQL
}

echo "=================== F5.0 身份断言（不可省）==================="
as_user "$B" "select 'current_user='||current_user;"

echo "=================== F5.1  A 读三表：各 1 行（期望 1/1/1）==================="
as_user "$A" "select 'projects='||count(*) from public.projects;
select 'docs='||count(*) from public.docs;
select 'assets='||count(*) from public.assets;"

echo "=================== F5.2  B 读三表：各 0 行（期望 0/0/0）==================="
as_user "$B" "select 'projects='||count(*) from public.projects;
select 'docs='||count(*) from public.docs;
select 'assets='||count(*) from public.assets;"

echo "=================== F5.3  B 改 A 文档：0 行 + A 回查 version 仍 1 ==================="
as_user "$B" "update public.docs set payload='{}'::jsonb where project_id='${PROJ_A}' returning project_id;"
echo "A 回查 version（期望 1）:"
as_user "$A" "select 'version='||version from public.docs where project_id='${PROJ_A}';"

echo "=================== F5.4  B 删 A 素材：0 行 + A 回查仍在 ==================="
as_user "$B" "delete from public.assets where id='${ASSET_A}' returning id;"
echo "A 回查 assets 行数（期望 1）:"
as_user "$A" "select 'assets='||count(*) from public.assets where id='${ASSET_A}';"

echo "=================== F5.5  B 冒充 A 建项目：应报 RLS 违反 ==================="
as_user "$B" "insert into public.projects (id, owner_id, name, canvas, updated_at_ms)
values ('${OTHER}', '${A}', '冒名', '{}'::jsonb, 1) returning id;" 2>&1

echo "=================== F5.6  A 把项目送给 B：应被 with check 拒 + owner 仍是 A ==================="
as_user "$A" "update public.projects set owner_id='${B}' where id='${PROJ_A}' returning id;" 2>&1
echo "A 回查 owner_id（期望仍是 A）:"
as_user "$A" "select 'owner_id='||owner_id from public.projects where id='${PROJ_A}';"

echo "=================== F5.7  B 搬 A 文档到自己名下（B 无此项目）：0 行 ==================="
as_user "$B" "update public.docs set project_id='${OTHER}' where project_id='${PROJ_A}' returning project_id;"

echo "=================== F5.8  anon 读三表：0 行或 permission denied ==================="
psql "$DB_URL" -qAt <<SQL
begin;
set local role anon;
select 'projects='||count(*) from public.projects;
select 'docs='||count(*) from public.docs;
select 'assets='||count(*) from public.assets;
rollback;
SQL

echo "=================== F6  存储越权（API 路径，非直连）==================="
# 用 JWT_SECRET 现签两个 authenticated JWT（A / B），走 kong 存储 API。
mint() { # $1=sub
  node -e '
    const c=require("crypto");
    const secret=process.argv[1], sub=process.argv[2];
    const b64=(o)=>Buffer.from(JSON.stringify(o)).toString("base64url");
    const now=Math.floor(Date.now()/1000);
    const h=b64({alg:"HS256",typ:"JWT"});
    const p=b64({role:"authenticated",sub,iss:"supabase-demo",exp:now+3600,iat:now});
    const sig=c.createHmac("sha256",secret).update(h+"."+p).digest("base64url");
    process.stdout.write(h+"."+p+"."+sig);
  ' "$JWT_SECRET" "$1"
}
JWT_A="$(mint "$A")"
JWT_B="$(mint "$B")"
NONCE="$(date +%s)$$"

echo "F6a  B 上传到 A 的项目路径（期望 4xx / RLS 违反）:"
printf 'BADCODE' | curl -sS -m 10 -w "\n  HTTP %{http_code}\n" \
  -X POST "$API_URL/storage/v1/object/assets/${PROJ_A}/${NONCE}-b/pixel2.png" \
  -H "Authorization: Bearer ${JWT_B}" -H "apikey: ${ANON_KEY}" -H "Content-Type: text/plain" --data-binary @-

echo "F6b  A 上传到自己项目路径族（期望 2xx）:"
printf 'HELLO' | curl -sS -m 10 -w "\n  HTTP %{http_code}\n" \
  -X POST "$API_URL/storage/v1/object/assets/${PROJ_A}/${NONCE}-a/pixel3.png" \
  -H "Authorization: Bearer ${JWT_A}" -H "apikey: ${ANON_KEY}" -H "Content-Type: text/plain" --data-binary @-

echo "=================== 结束 ==================="
