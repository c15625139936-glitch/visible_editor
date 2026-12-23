-- P-08 补一列：`last_seen_at_ms`（最后一次听到这个会话的时刻）。
--
-- 为什么要加，而不是继续靠 `ended_at_ms`：
-- 播放页在 `pagehide` 时发的封口请求**在浏览器里不可靠**——跨域带 `apikey` /
-- `authorization` 属于非简单请求，必须先预检，而预检在卸载那一刻经常来不及完成。
-- 真机两次验收都撞上：一次是整条 end 没到（`watched_ms` 停在 0），一次是心跳把数据救回来了
-- 但 `ended_at_ms` 永远为空。这不是代码能修的，是平台限制。
--
-- 所以把两件事拆开：
-- ① `watched_ms / max_scene / finished` 由心跳（5s 一次，`final: false`）持续刷新 ——
--    数据新鲜度最多 5s，不依赖卸载；
-- ② `last_seen_at_ms` 记录"最后一次听到它"，于是"这场还在看吗"可以判
--    `now() - last_seen_at_ms < 30s`，不再需要 `ended_at_ms is null` 这个不可靠信号；
-- ③ `ended_at_ms` 降级为 best-effort：能封就封（浏览器赏脸时），封不上也不影响任何统计。
--
-- 回填：历史行的 `last_seen_at_ms` 取 `ended_at_ms`，没有封口时间就取
-- `started_at_ms + watched_ms`（心跳落过的时长，比 started_at_ms 更接近实际结束时刻）。

alter table public.share_play_sessions add column last_seen_at_ms bigint;

update public.share_play_sessions
   set last_seen_at_ms = coalesce(ended_at_ms, started_at_ms + watched_ms);

alter table public.share_play_sessions
  alter column last_seen_at_ms set not null;

alter table public.share_play_sessions
  add constraint share_play_sessions_last_seen_check
  check (last_seen_at_ms >= started_at_ms);

comment on column public.share_play_sessions.last_seen_at_ms is
  '最后一次收到该会话心跳的时刻。`now() - last_seen_at_ms < 30s` 判"还在看"；不要用 ended_at_ms is null 判，卸载请求不可靠。';
