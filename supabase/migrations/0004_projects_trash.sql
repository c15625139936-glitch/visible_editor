-- T42 / 回收站：项目级软删除 + 7 天保留期 + 回收站内禁写。
--
-- 口径：PRD R-03「删除为软删除，回收站保留 7 天」，用例 PRJ-05（7 天内恢复）/ PRJ-06（超 7 天清理）
-- 同口径；任务清单 T42 验收里写的「30 天」按 PRD 修正（常数只在 api.ts 的 TRASH_RETENTION_MS 一处）。
--
-- 时间列沿用 bigint 毫秒（D2）：deleted_at_ms = 软删时刻，null 表示活着。
-- 不引 status 枚举（同 T23 的 D3 理由）：一个 nullable 时间列就能表达"何时进回收站"，
-- 而"还有多久被清"要按它算，枚举还得再存一份时间。

alter table public.projects
  add column deleted_at_ms bigint
  constraint projects_deleted_at_positive check (deleted_at_ms is null or deleted_at_ms > 0);

-- 回收站列表按"最近进的在前"，且只查软删行：partial index 不占活项目的空间。
create index projects_owner_deleted_idx
  on public.projects (owner_id, deleted_at_ms desc)
  where deleted_at_ms is not null;

-- 活着的项目 = 归属是自己 且 未软删。docs 的写策略改判它：
-- 回收站里的文档仍可读（恢复前要能预览），但不可写 —— 否则"恢复后内容完整"落空。
create function public.is_project_live(p_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.projects
    where id = p_id and owner_id = (select auth.uid()) and deleted_at_ms is null
  );
$$;

-- create function 默认对 public 授权，不撤就等于 anon 也能调（与 0001 的 is_project_owner 同一条纪律）。
revoke all on function public.is_project_live(uuid) from public;
grant execute on function public.is_project_live(uuid) to authenticated;

-- 只改写方向的两条策略；select / delete 保持 is_project_owner 不变。
drop policy docs_insert_own on public.docs;
create policy docs_insert_own on public.docs
  for insert to authenticated
  with check (public.is_project_live(project_id));

-- USING 保留归属判定，WITH CHECK 收紧到「项目活着」——这不是笔误，是 RLS 的两段判定：
--   `using` 不过 = 该行对本次 UPDATE 不可见 = **静默 0 行，不报错**，会被 saveDoc 误判成 CAS 冲突，
--   用户看到"文档已被其他会话修改"，而真相是"项目在回收站里"；
--   `with check` 不过 = 明确抛 42501，回收站里的写与真并发彻底分开。
drop policy docs_update_own on public.docs;
create policy docs_update_own on public.docs
  for update to authenticated
  using (public.is_project_owner(project_id))
  with check (public.is_project_live(project_id));
