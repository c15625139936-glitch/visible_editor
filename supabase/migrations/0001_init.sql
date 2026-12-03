-- CHG-032 / T06：3 表 / 12 条 RLS / 1 个私有桶。业务时间一律 bigint 毫秒（D2）。
-- 幂等由 `supabase db reset`（drop 重建）保证，不写 if not exists、不用 create or replace（D7）。
--
-- assets 列以 T04 `packages/data/src/api.ts` 的 `Asset` 契约为权威（16 号派发书 §4 是据契约推定的）：
--   补齐 width / height / duration_ms / file_name（`getAsset`/`listAssets` 与 `commitAssetUpload` 需要）；
--   保留 storage_path（§6 存储 RLS 靠路径首段定位项目）；
--   删去 §4 推定多出的 kind / status（无任何 DataApi 方法读写，违 D1）。

-- ===================================================================
-- 表
-- ===================================================================

create table public.projects (
  id            uuid   primary key,
  owner_id      uuid   not null references auth.users (id) on delete cascade,
  name          text   not null,
  canvas        jsonb  not null,
  updated_at_ms bigint not null
);

-- canvas 直接存 {width,height}（对齐契约 Project.canvas，无 createdAtMs）；owner_id 是 DB 侧归属，不在 API Project 类型暴露（D4）。

create index projects_owner_updated_idx
  on public.projects (owner_id, updated_at_ms desc);

create table public.docs (
  project_id    uuid        primary key references public.projects (id) on delete cascade,
  version       integer     not null check (version > 0),
  payload       jsonb       not null,
  updated_at_ms bigint      not null
);

-- 一项目一文档：主键即 project_id（D3）；version 用 `where version = $expected` 原子判定，无 trigger。

create table public.assets (
  id            uuid        primary key,
  project_id    uuid        not null references public.projects (id) on delete cascade,
  file_name     text        not null,
  mime          text        not null,
  size_bytes    bigint      not null check (size_bytes >= 0),
  width         integer     not null check (width >= 0),
  height        integer     not null check (height >= 0),
  duration_ms   bigint      check (duration_ms is null or duration_ms >= 0),
  storage_path  text        not null,
  created_at_ms bigint      not null,
  -- storage_path 是派生缓存：钉死 = {project_id}/{id}/{file_name}。否则会出现"行属 A、路径指 B"，
  -- 而存储桶 RLS 只看路径首段定位项目，行归属与存储归属就会各说各话。
  constraint assets_path_consistent check (
    storage_path = project_id::text || '/' || id::text || '/' || file_name
  )
);

-- 不存 owner_id：归属统一走 is_project_owner(project_id)（D4）。

create index assets_project_created_idx
  on public.assets (project_id, created_at_ms desc);

-- 两段式上传的 commitAssetUpload 靠路径定位；重复提交同一路径应撞唯一索引，而非产生两条记录。
create unique index assets_storage_path_key
  on public.assets (storage_path);

-- ===================================================================
-- 归属判定函数（security definer，D4）
-- ===================================================================

create function public.is_project_owner(p uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.projects
    where id = p and owner_id = (select auth.uid())
  );
$$;

create function public.is_project_owner_path(p text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.projects
    where id::text = p and owner_id = (select auth.uid())
  );
$$;

-- create function 默认对 public 授权，不撤就等于 anon 也能调（提权面）。
revoke all on function public.is_project_owner(uuid) from public;
revoke all on function public.is_project_owner_path(text) from public;
grant execute on function public.is_project_owner(uuid) to authenticated;
grant execute on function public.is_project_owner_path(text) to authenticated;

-- ===================================================================
-- RLS：3 表全开，策略只给 authenticated，不给 anon 任何策略（D5，默认 deny）
-- ===================================================================

alter table public.projects enable row level security;
alter table public.docs     enable row level security;
alter table public.assets   enable row level security;

-- projects（4）：owner_id 直比
create policy projects_select_own on public.projects
  for select to authenticated
  using (owner_id = (select auth.uid()));

create policy projects_insert_own on public.projects
  for insert to authenticated
  with check (owner_id = (select auth.uid()));

-- with check 非当前必需，定位为"将来 using 放宽时的兜底"：按 PostgreSQL 文档，UPDATE 省略
-- with check 时会回退用 using 兼作"可见性 + 写回"两道检查；本谓词已约束 owner_id，故删掉
-- with check 仍拒绝 A 把 owner_id 改成 B（F8.2 实测）。当前真正兜住越权的是 using，不是这一行。
create policy projects_update_own on public.projects
  for update to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

create policy projects_delete_own on public.projects
  for delete to authenticated
  using (owner_id = (select auth.uid()));

-- docs（4）：经 is_project_owner 判归属
create policy docs_select_own on public.docs
  for select to authenticated
  using (public.is_project_owner(project_id));

create policy docs_insert_own on public.docs
  for insert to authenticated
  with check (public.is_project_owner(project_id));

create policy docs_update_own on public.docs
  for update to authenticated
  using (public.is_project_owner(project_id))
  with check (public.is_project_owner(project_id));

create policy docs_delete_own on public.docs
  for delete to authenticated
  using (public.is_project_owner(project_id));

-- assets（4）：经 is_project_owner 判归属
create policy assets_select_own on public.assets
  for select to authenticated
  using (public.is_project_owner(project_id));

create policy assets_insert_own on public.assets
  for insert to authenticated
  with check (public.is_project_owner(project_id));

create policy assets_update_own on public.assets
  for update to authenticated
  using (public.is_project_owner(project_id))
  with check (public.is_project_owner(project_id));

create policy assets_delete_own on public.assets
  for delete to authenticated
  using (public.is_project_owner(project_id));

-- ===================================================================
-- 存储桶（私有）+ storage.objects 三条策略（D6）
-- ===================================================================

insert into storage.buckets (id, name, public)
values ('assets', 'assets', false);

-- 路径约定 {project_id}/{asset_id}/{filename}，storage.foldername 下标从 1 开始，[1] 即 project_id。
-- 用文本版 is_project_owner_path，不 cast uuid：路径非法时抛错会变 500 而非拒绝（D6）。
create policy assets_obj_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'assets'
    and public.is_project_owner_path((storage.foldername(name))[1])
  );

create policy assets_obj_select on storage.objects
  for select to authenticated
  using (
    bucket_id = 'assets'
    and public.is_project_owner_path((storage.foldername(name))[1])
  );

create policy assets_obj_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'assets'
    and public.is_project_owner_path((storage.foldername(name))[1])
  );
