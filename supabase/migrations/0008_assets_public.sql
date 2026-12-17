-- CAN-01a：把 assets 桶转为 public，让音频能拿到**可以写进文档**的长期地址。
--
-- 为什么要动它：`AudioCue.src` 是要进 doc、进分享快照、进导出的一条字符串。素材目前只能拿到
-- 签名 URL（`getAssetUrl`，TTL 300 秒），把它写进文档等于让作品在五分钟后静默——播放页打不开、
-- 导出没有声音，而用户看不出这是设计问题。另一种做法是 doc 里存 `asset://<id>` 再在读取侧解析，
-- 但那要给播放页开 `@repo/data` 依赖（它的 `share-doc.ts` 明确只用匿名 fetch），并且编辑预览、
-- 播放、导出三处各解析一次；一处漏了就是一处静默失败。
--
-- 代价（必须写在迁移里，不能只写在派发书里）：桶转公开后，任何拿到 `/object/public/assets/<path>`
-- 的人都能下载该素材，不再需要登录。path 形如 `<projectId>/<assetId>/<fileName>`，两个 uuid
-- 难以枚举，但一旦 URL 被分享出去就等于公开。可逆：把 public 改回 false 即可（已存进文档的 URL
-- 会立刻 403，所以真要回退还必须同时清理/重写文档里的 src——这不是"一条 SQL 回滚"能解决的事）。
--
-- 只动桶标记，不改任何 storage.objects 策略：public 桶的读走 `/object/public/` 路由，
-- 由网关直接放行，不经过 RLS；authenticated 侧原有的 select/insert/update/delete 策略
-- 仍然管住 `from('assets').upload()` 这类需要令牌的路径，两套通道互不替代。
update storage.buckets
set public = true
where id = 'assets';
