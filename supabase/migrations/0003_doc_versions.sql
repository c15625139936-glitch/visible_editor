-- T41：版本历史与回滚。只追加，不改 0001/0002。
--
-- 三条口径：
-- ① 快照由**触发器**写，不由 DataApi 写：docs 的写入方现在只有 saveDoc 一条，但触发器是
--    "任何写入者都绕不过"的保证（psql / 批量导入 / 手工修数据都留痕）。客户端没有
--    doc_versions 的 insert 策略 —— 历史只能由库自己产生，伪造"从来没存在过的版本"不可能。
-- ② 快照记「写入之后的 (version, payload)」，所以 insert 也留痕（version = 1）。
-- ③ 回滚不改 version、不清历史：把旧 payload 追加成新版本（见 data 层 restoreDocVersion），
--    Autosave 的 baseVersion 照常推进，回滚后可继续编辑。
--
-- 保留策略：每项目最新 100 条，超出由同一个触发器删掉。docs 单份 payload 几十 KB 级，
-- 100 条即明确上限（约 1–3 MB/项目）；更长历史归 T42 的归档清理。

create table public.doc_versions (
  project_id    uuid    not null references public.projects (id) on delete cascade,
  version       integer not null check (version > 0),
  payload       jsonb   not null,
  created_at_ms bigint  not null,
  primary key (project_id, version)
);

comment on table public.doc_versions is
  '文档快照（T41）：由 docs 的触发器写入，每个 (project_id, version) 一行；保留最新 100 条';

-- 界面读的是"最近的在前"，倒序检索走这条索引。
create index doc_versions_project_version_idx
  on public.doc_versions (project_id, version desc);

-- ===================================================================
-- 快照触发器（security definer：写入不受 doc_versions 的 RLS 限制）
-- ===================================================================

create function public.snapshot_doc_version()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.doc_versions (project_id, version, payload, created_at_ms)
  values (new.project_id, new.version, new.payload, new.updated_at_ms)
  on conflict (project_id, version) do nothing;

  -- 保留最新 100 条：keep 里最小的那个 version，比它更旧的全删。
  delete from public.doc_versions
  where project_id = new.project_id
    and version < (
      select coalesce(min(version), 0)
      from (
        select version
        from public.doc_versions
        where project_id = new.project_id
        order by version desc
        limit 100
      ) as keep
    );

  return null;  -- after trigger：返回值被忽略
end;
$$;

revoke all on function public.snapshot_doc_version() from public;

create trigger docs_snapshot_version
  after insert or update on public.docs
  for each row execute function public.snapshot_doc_version();

-- ===================================================================
-- RLS：只读。写入路径唯一是上面的触发器。
-- ===================================================================

alter table public.doc_versions enable row level security;

create policy doc_versions_select_own on public.doc_versions
  for select to authenticated
  using (public.is_project_owner(project_id));

-- 刻意不建 insert / update / delete 策略：默认 deny —— 客户端伪造不了历史。
-- T42 的清理走 service_role 或另一个 definer 函数，不需要给 authenticated 开写权限。

-- ===================================================================
-- 回填：db reset 后已有 docs（seed 自带一份）也要有 v1 快照
-- ===================================================================

insert into public.doc_versions (project_id, version, payload, created_at_ms)
select project_id, version, payload, updated_at_ms from public.docs
on conflict (project_id, version) do nothing;
