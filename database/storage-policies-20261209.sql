-- Storage policies for the Zone 7 media bucket (run once, 2026-12-09)
-- =====================================================================
-- Why: the public/publishable key can INSERT new objects but cannot UPDATE
-- or DELETE them. That breaks two things:
--   1. admin image replacement (cover/gallery upload over an existing file)
--   2. sync/recompress_storage.py, which rewrites gallery JPEGs in place
--      to shrink the bucket (no URL or DB changes needed).
--
-- Scope: the policies below are limited to the two media folders
-- (covers/ and gallery/). Everything else in the bucket keeps its current
-- rules. The bucket is already anon-INSERT-able - this only extends that
-- to overwriting and removing files the site itself owns, which is what
-- the recompress and admin flows need.
--
-- Paste this whole file into Supabase -> SQL Editor -> Run. Safe to
-- re-run: existing policies with these names are dropped first.

drop policy if exists "z7 project images update" on storage.objects;
create policy "z7 project images update" on storage.objects
  for update to anon
  using (bucket_id = 'project-images'
         and (name like 'covers/%' or name like 'gallery/%'))
  with check (bucket_id = 'project-images'
              and (name like 'covers/%' or name like 'gallery/%'));

drop policy if exists "z7 project images delete" on storage.objects;
create policy "z7 project images delete" on storage.objects
  for delete to anon
  using (bucket_id = 'project-images'
         and (name like 'covers/%' or name like 'gallery/%'));

-- Result grid: every policy that grants access to this bucket.
select policyname, cmd, roles, qual, with_check
from pg_policies
where schemaname = 'storage' and tablename = 'objects'
  and (policyname like 'z7 project images%'
       or qual like '%project-images%'
       or with_check like '%project-images%')
order by policyname;
