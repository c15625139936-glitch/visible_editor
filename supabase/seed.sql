-- T06 本地种子：仅本地实例，`supabase db reset` 会重放本文件。
-- 只造越权实测需要的最小数据：A 拥有一个项目 + 一段文档 + 一条素材；B 什么都不拥有。
-- service_role 只出现在运维/测试侧（D8）；本文件不含任何 key。

-- -------------------------------------------------------------------
-- 两个测试账号
-- -------------------------------------------------------------------
-- 只插 auth.users 最小行：不发真实登录，用 JWT claims 模拟身份，故不需要 identities / 真实密码。
-- auth.users 是 Supabase 自带表，其时间列是 timestamptz——D2 只管我们自己的三张业务表。
--
-- 但"最小"有个下限：GoTrue 的 `GET /auth/v1/user` 扫描整行时，那七个 token 列若是 NULL 会直接 500
-- （`converting NULL to string is unsupported`）。P-08 的 `share-play-stats` 靠 `/user` 认人，
-- 于是"只插必需列"的种法会让访问统计永久返回 401。这七列补成空串，语义上正等于"没有待用的令牌"。
insert into auth.users (
  id, instance_id, aud, role, email,
  encrypted_password, email_confirmed_at, created_at, updated_at,
  raw_app_meta_data, raw_user_meta_data,
  confirmation_token, recovery_token, email_change, email_change_token_new,
  email_change_token_current, phone_change, phone_change_token, reauthentication_token
) values
  ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'a@local.test', 'x', now(), now(), now(),
   '{"provider":"email","providers":["email"]}', '{"name":"A"}',
   '', '', '', '', '', '', '', ''),
  ('22222222-2222-2222-2222-222222222222', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'b@local.test', 'x', now(), now(), now(),
   '{"provider":"email","providers":["email"]}', '{"name":"B"}',
   '', '', '', '', '', '', '', '');

-- -------------------------------------------------------------------
-- A 的项目 / 文档 / 素材
-- -------------------------------------------------------------------

insert into public.projects (id, owner_id, name, canvas, updated_at_ms)
values (
  'aaaaaaaa-0000-0000-0000-000000000001',
  '11111111-1111-1111-1111-111111111111',
  'A 的项目',
  '{"width":1920,"height":1080}'::jsonb,
  1700000000000
);

insert into public.docs (project_id, version, payload, updated_at_ms)
values (
  'aaaaaaaa-0000-0000-0000-000000000001',
  1,
  '{"version":1,"id":"doc_seed","title":"种子文档","canvas":{"width":1920,"height":1080},"scenes":[{"id":"scene_seed","name":"开场","duration":5000}]}'::jsonb,
  1700000000000
);

-- assets 列以 api.ts 的 Asset 契约为准（见 0001_init.sql 顶部说明）。
insert into public.assets (
  id, project_id, file_name, mime, size_bytes, width, height, duration_ms, storage_path, created_at_ms
) values (
  'bbbbbbbb-0000-0000-0000-000000000001',
  'aaaaaaaa-0000-0000-0000-000000000001',
  'pixel.png', 'image/png', 1024,
  1, 1, null,
  'aaaaaaaa-0000-0000-0000-000000000001/bbbbbbbb-0000-0000-0000-000000000001/pixel.png',
  1700000000000
);
