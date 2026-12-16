-- assets 桶缺 storage.objects 的 update 策略。`upsert:true` 在“对象已存在”时走 UPDATE，
-- 只有 insert 策略时会被 403 AccessDenied（new row violates row-level security policy）挡掉。
-- 触发场景真实存在：同一 asset 上传中断后重试会覆盖同一路径（本刀实测：db reset 后首次全量绿、
-- 第二次同套用例红，红在 rls.matrix 的“A 上传自己的对象应成功”）。
-- using 判旧行、with check 判新行，两段都必须判 owner 路径：只判 using 等于允许把对象改名搬进别人项目。
create policy assets_obj_update on storage.objects
  for update to authenticated
  using (
    bucket_id = 'assets'
    and public.is_project_owner_path((storage.foldername(name))[1])
  )
  with check (
    bucket_id = 'assets'
    and public.is_project_owner_path((storage.foldername(name))[1])
  );
