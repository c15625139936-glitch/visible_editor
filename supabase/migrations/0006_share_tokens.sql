-- T36 / 分享令牌。三件事先说清，否则这张表很容易被做成「公开链接 = 公开项目」：
--
-- ① **表本身不给 anon 读**。匿名访问走 Edge Function `share-resolve`（service role 读表 +
--    校验撤回/过期），函数只回传 doc 内容，不回传项目清单或素材直链 —— EXP-06 要的就是
--    「网络请求里不出现素材原始直链」。
-- ② `token` 是**主键本身**（不是自增 id 再查）：令牌即凭据，随机长串由调用方生成，
--    库里只存字符串，避免「id 可枚举 + 令牌另存」两套东西。EXP-08 枚举 20 个必须全失败。
-- ③ `doc_version` 钉住「发布时是哪一版」：撤回后原链接立即失效（EXP-07），
--    重新发布是一条新令牌（旧行保留并打 `revoked_at_ms`），这样「同一个链接内容变了」
--    在数据上是不可表达的。

create table public.share_tokens (
  token          text     primary key check (char_length(token) between 32 and 128),
  project_id     uuid     not null references public.projects (id) on delete cascade,
  doc_version    integer  not null check (doc_version > 0),
  created_at_ms  bigint   not null,
  revoked_at_ms  bigint   check (revoked_at_ms is null or revoked_at_ms >= created_at_ms),
  expires_at_ms  bigint   check (expires_at_ms is null or expires_at_ms > created_at_ms)
);

-- 一项目同时最多一条有效令牌：重新发布 = 先撤旧的再加新的（EXP-07 的「立即失效」靠它成立）
create unique index share_tokens_one_live_idx
  on public.share_tokens (project_id)
  where revoked_at_ms is null;

create index share_tokens_project_idx on public.share_tokens (project_id, created_at_ms desc);

alter table public.share_tokens enable row level security;

-- owner 管理自己的令牌。沿用 T42 的两段判定：insert 只判 live（回收站里的项目不许新发布），
-- update 用 owner + live；select 留 owner（要能在界面上看到"当前链接是否有效"）。
create policy share_tokens_select_own on public.share_tokens
  for select to authenticated
  using (public.is_project_owner(project_id));

create policy share_tokens_insert_own on public.share_tokens
  for insert to authenticated
  with check (public.is_project_owner(project_id) and public.is_project_live(project_id));

create policy share_tokens_update_own on public.share_tokens
  for update to authenticated
  using (public.is_project_owner(project_id))
  with check (public.is_project_owner(project_id) and public.is_project_live(project_id));

create policy share_tokens_delete_own on public.share_tokens
  for delete to authenticated
  using (public.is_project_owner(project_id));
