-- Storage policies for the Zone 7 media bucket (run once, 2026-12-09)
-- =====================================================================
-- Why: the public/publishable key can INSERT new objects but cannot UPDATE
-- or DELETE them. That breaks two things:
--   1. admin image replacement (cover/gallery upload over an existing file)
--   2. sync/recompress_storage.py, which rewrites gallery JPEGs in place
--      to shrink the bucket (no URL or DB changes needed).
--
-- Paste this whole file into Supabase -> SQL Editor -> Run. It is safe to
-- re-run: existing policies with these names are dropped first.

drop policy if exists "z7 project images update" on storage.objects;
create policy "z7 project images update" on storage.objects
  for update to anon
  using (bucket_id = 'project-images')
  with check (bucket_id = 'project-images');

drop policy if exists "z7 project images delete" on storage.objects;
create policy "z7 project images delete" on storage.objects
  for delete to anon
  using (bucket_id = 'project-images');

-- Result grid: the four commands that should be present on the bucket.
select policyname, cmd
from pg_policies
where schemaname = 'storage' and tablename = 'objects'
  and (policyname like 'z7 project images%'
       or qual like '%project-images%'
       or with_check like '%project-images%')
order by policyname;
