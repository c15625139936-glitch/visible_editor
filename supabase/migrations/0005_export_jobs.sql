-- T37 / 导出任务表：这张表记的是「意图 + 进度日志」，真正的编码永远在浏览器里
-- （`packages/renderer/src/export/exporter.ts`，WebCodecs）。为什么还需要库表：
-- ① EXP-04 要求「刷新后重试复用同一版本快照」-> `doc_version` 把快照钉住；
-- ② 多端/多标签页要知道同一份作品是否正在导出 -> 靠 partial unique index 表达"队列"；
-- ③ 失败可重试、进度可见 -> `attempts` 与 `frames_*` 就是重试与进度的可读事实。
--
-- 不把帧搬到服务器算：与「一份文档驱动全部、客户端渲染」正面对立。这张表不参与渲染。

create table public.export_jobs (
  id             uuid        primary key,
  project_id     uuid        not null references public.projects (id) on delete cascade,
  doc_version    integer     not null check (doc_version > 0),
  target         text        not null check (target in ('webm_1080p', 'webm_720p')),
  status         text        not null
                             check (status in ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
  frames_total   integer     not null default 0 check (frames_total >= 0),
  frames_encoded integer     not null default 0 check (frames_encoded >= 0),
  frames_dropped integer     not null default 0 check (frames_dropped >= 0),
  error_reason   text,
  storage_path   text,
  size_bytes     bigint      check (size_bytes is null or size_bytes >= 0),
  attempts       integer     not null default 1 check (attempts > 0),
  created_at_ms  bigint      not null,
  updated_at_ms  bigint      not null
);

create index export_jobs_project_idx
  on public.export_jobs (project_id, created_at_ms desc);

-- 「队列」的库级含义：同一项目同时最多一个非终态任务。
-- 两端同时导出会抢同一份输出，靠界面拦不住（另一个标签页不知道这边在导）。
create unique index export_jobs_one_active_idx
  on public.export_jobs (project_id)
  where status in ('queued', 'running');

alter table public.export_jobs enable row level security;

create policy export_jobs_select_own on public.export_jobs
  for select to authenticated
  using (public.is_project_owner(project_id));

-- 写策略沿用 T42 的两段判定：insert 只判 live；update 是 owner 可见 + live 才允许改。
create policy export_jobs_insert_own on public.export_jobs
  for insert to authenticated
  with check (public.is_project_live(project_id));

create policy export_jobs_update_own on public.export_jobs
  for update to authenticated
  using (public.is_project_owner(project_id))
  with check (public.is_project_live(project_id));

create policy export_jobs_delete_own on public.export_jobs
  for delete to authenticated
  using (public.is_project_owner(project_id));

-- 实时订阅：进度要能推到别的标签页/别的设备（任务书原话「jobs 表 + 实时订阅」）
alter publication supabase_realtime add table public.export_jobs;
