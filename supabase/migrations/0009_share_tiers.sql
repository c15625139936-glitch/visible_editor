-- T61 / P-04：分享两档 + 下载开关 + 公开页钉版本。
--
-- 三件事先说清，否则这张表很容易被做成「一条链接既当链接又当公开页」：
--
-- ① **两档二选一，不是并存**。`share_tokens_one_live_idx`（0006 建的部分唯一索引，
--    `(project_id) WHERE revoked_at_ms IS NULL`）保持不变：一个项目同时只有一条有效分享，
--    换档 = 撤旧的 + 发新的。这样「撤回」的语义只有一个入口，不会出现"撤了链接档、
--    公开页还在"的第二种状态。
-- ② **公开页没有 TTL，链接档有**（7 天，界面层给 `expires_at_ms`）。这一条写成形状约束
--    而不是靠代码自觉：`kind='public'` 的行 `expires_at_ms` 必须为 null，`kind='link'` 必须
--    没有 slug。库里出现的非法组合应当在写入那一刻就失败。
-- ③ **下载开关是产品承诺，不是技术强制**。`download_allowed` 只决定播放页是否显示/接受
--    导出（客户端两处：按钮 + `?export=1`）。素材直链、录屏、抓包都拦不住——
--    要真强制只能把转码与分发搬到服务端（P-05 里已否掉的 C 路线），不做。

alter table public.share_tokens
  add column kind             text    not null default 'link',
  add column slug             text,
  add column download_allowed boolean not null default true;

-- 老行天然满足：kind 落到 'link'、slug 为 null、download_allowed 为 true。
alter table public.share_tokens
  add constraint share_tokens_kind_check check (kind in ('link', 'public'));

-- slug 与 token 同属"凭据"，长度下界 22（base32 下约 110 bit），上限与 token 一样给 64 够用
alter table public.share_tokens
  add constraint share_tokens_slug_len check (slug is null or char_length(slug) between 22 and 64);

-- 两档的形状：公开页必须有 slug 且不限期；链接档不许有 slug
alter table public.share_tokens
  add constraint share_tokens_tier_shape check (
    (kind = 'public' and slug is not null and expires_at_ms is null)
    or (kind = 'link' and slug is null)
  );

-- slug 是 URL 里唯一的东西（`?p=<slug>`），必须全局唯一；token 的唯一性由主键给
create unique index share_tokens_slug_idx
  on public.share_tokens (slug)
  where slug is not null;

comment on column public.share_tokens.kind is
  '分享档位：link（7 天 TTL、可撤回）/ public（公开页，无 TTL、slug 定位、钉版本）';
comment on column public.share_tokens.slug is
  '公开页地址里的凭据（22..64 字符）；link 档为 null';
comment on column public.share_tokens.download_allowed is
  '下载开关：只控制播放页的导出入口（按钮 + ?export=1），不做技术强制';
