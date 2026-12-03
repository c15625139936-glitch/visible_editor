-- CHG-033 / T23：为两段式上传补"半成品"标记。只追加，不改 0001。
--
-- D2/D3：assets 加 ready_at_ms bigint（可空），null = 未就绪。begin 插 pending 行时 ready_at_ms 为
--   null，commit 填实测宽高与 ready_at_ms = now()。不引 status 枚举（就绪天然按时间区分，且
--   T38 清理任务要按"就绪多久"计量）。
--
-- 配套（偏离，见交接）：0001 把 width/height 定为 NOT NULL，但那早于"begin 先插一行、宽高尚未
--   测得"的两段式模型（§4 begin 写 width/height 为 null）。这里放宽为可空，commit 再填实测值；
--   0001 的 check (width >= 0)/(height >= 0) 保留——Postgres 的 check 对 NULL 恒真，不受影响。

alter table public.assets add column ready_at_ms bigint;

comment on column public.assets.ready_at_ms is
  '素材就绪时间（epoch 毫秒）；NULL 表示 begin 已插行但尚未 commit（半成品，不对 list/get 暴露）';

alter table public.assets alter column width  drop not null;
alter table public.assets alter column height drop not null;

-- D11（10.1）：归属由 DB 默认值提供，不由 DataDeps 传 userId。
--   理由：单一真相源（deps 的 id 与 JWT 的 id 会不一致）、不增一次 auth.getUser() 往返、
--   与 projects_insert_own 的 with check(owner_id = auth.uid()) 自洽。service_role/anon 下
--   auth.uid() 为 null → 撞 owner_id NOT NULL → 明确失败，不会建出无主项目。
alter table public.projects alter column owner_id set default auth.uid();

-- 10.3：listAssets 查"本项目 + 只要就绪 + created_at_ms 倒序"；部分索引让 planner 跳过半成品行。
create index assets_ready_idx
  on public.assets (project_id, created_at_ms desc)
  where ready_at_ms is not null;
