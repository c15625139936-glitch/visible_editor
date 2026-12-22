-- P-08 / 访问统计（会话口径）。
--
-- 三条口径先说清，否则这张表很容易被做成「一次上报一行」的请求日志：
--
-- ① **一行 = 一个会话**，不是一次请求。播放页进入时开一行（`share-play-start`），
--    离开或心跳时补 `ended_at_ms / watched_ms / max_scene`（`share-play-end`）。
--    "播放次数" 就是这张表的行数；平均观看时长就是 `watched_ms` 的均值。
--    按请求数记的话，刷新一次就 +1，作者看到的是自己被灌水的数字。
-- ② **不做设备指纹**：去重键是服务端生成的 `id`（uuid），客户端拿不到也不参与。
--    同一人开两次就是两行——这是会话口径的应有之义，不追求"独立观众"，
--    因为匿名场景做设备级追踪要在播放页存持久 id，隐私上说不过去。
-- ③ **只认 token，不认 slug**。公开页进来先按 slug 解析到 token 再落库，
--    这样同一条分享换档（link ↔ public）时统计不会断成两段。
--
-- 表对本项目之外的角色完全不可见：开 RLS 但**一条策略都不建**，
-- 于是 anon / authenticated 都读不到也写不进；只有 service role（Edge Function）能碰。
-- 作者侧的统计走 `share-play-stats` 函数：它先用调用者的 JWT 认人，再用 service role 查。

create table public.share_play_sessions (
  id            uuid    primary key default gen_random_uuid(),
  -- 指向被播放的那条分享。分享被删（撤回后清理）时统计跟着走，不留下孤儿行
  token         text    not null references public.share_tokens (token) on delete cascade,
  started_at_ms bigint  not null,
  -- end 只允许写一次：`ended_at_ms is null` 既是幂等条件也是"这场还在看"的标记
  ended_at_ms   bigint  check (ended_at_ms is null or ended_at_ms >= started_at_ms),
  -- 累计观看毫秒（客户端心跳累加，服务端只做区间校验，不做时间推算——
  -- 标签页切后台时浏览器会掐定时器，服务端算出来的时长会系统性地偏短）
  watched_ms    integer not null default 0 check (watched_ms >= 0),
  -- 跳到过的最远场景下标（0 基）。跳出分布 = 这个字段的直方图
  max_scene     integer not null default 0 check (max_scene >= 0),
  -- 播放时的场景总数，用于判断"跳出在最后一幕"和"作品后来变长了"
  scene_count   integer not null default 0 check (scene_count >= 0),
  -- 是否看到结尾（最后一幕播完）。与 max_scene 冗余，但查询时不用再 join 文档
  finished      boolean not null default false
);

-- 统计只按 (token, 时间窗) 查：列出最近 N 天、或全量聚合
create index share_play_sessions_token_started_idx
  on public.share_play_sessions (token, started_at_ms desc);

alter table public.share_play_sessions enable row level security;

-- 刻意不建任何策略：这张表只服务端读写。
comment on table public.share_play_sessions is
  'P-08 播放会话：一行 = 一个会话（不是一次请求）；anon/authenticated 无策略，仅 service role 可读写';
