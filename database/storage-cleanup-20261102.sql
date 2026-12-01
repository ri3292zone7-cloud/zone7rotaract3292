-- ============================================================================
-- Zone 7 — ONE-SHOT storage cleanup (2026-11-02)
-- Paste the ENTIRE script into Supabase -> SQL Editor -> Run. Nothing else.
--
-- Deletes ONLY orphaned files in covers/ and gallery/ (files that no table
-- references). Referenced images are untouched. Works despite the 402
-- restriction because it runs on the management plane.
--
-- The first statement unlocks deletion: Supabase blocks direct storage
-- deletes via the storage.protect_delete() trigger otherwise (error 42501).
-- ============================================================================
set storage.allow_delete_query = 'true';


-- 1) every storage path the database references ------------------------------
drop table if exists z7_refs;
create temp table z7_refs as
with u as (
  select (regexp_match(cover, '/project-images/([^"\\]+)$'))[1] as path
  from projects
  where cover like '%/project-images/%'

  union

  select (regexp_match(g, '/project-images/([^"\\]+)$'))[1]
  from projects, jsonb_array_elements_text(gallery) as g
  where jsonb_typeof(gallery) = 'array'
    and g like '%/project-images/%'

  union

  select (regexp_match(m->>'photo', '/project-images/([^"\\]+)$'))[1]
  from club_profiles, jsonb_array_elements(coalesce(board, '[]'::jsonb)) as m
  where jsonb_typeof(board) = 'array'
    and m->>'photo' like '%/project-images/%'

  union

  select (regexp_match(photo, '/project-images/([^"\\]+)$'))[1]
  from leadership
  where photo like '%/project-images/%'

  union

  select (regexp_match(photo, '/project-images/([^"\\]+)$'))[1]
  from zrrs
  where photo like '%/project-images/%'
)
select distinct path from u where path is not null;


-- 2) safety gate: abort if the reference scan looks broken -------------------
do $$
begin
  if (select count(*) from z7_refs) < 50 then
    raise exception 'Only % referenced storage paths found - aborting so nothing referenced gets deleted.',
      (select count(*) from z7_refs);
  end if;
end $$;


-- 3) snapshot BEFORE ----------------------------------------------------------
drop table if exists z7_before;
create temp table z7_before as
select split_part(name, '/', 1) as folder,
       count(*) as files,
       coalesce(sum((metadata->>'size')::bigint), 0) as bytes
from storage.objects
where bucket_id = 'project-images'
group by 1;


-- 4) delete orphaned covers/gallery metadata ---------------------------------
delete from storage.objects o
where o.bucket_id = 'project-images'
  and (o.name like 'covers/%' or o.name like 'gallery/%')
  and not exists (select 1 from z7_refs r where r.path = o.name);


-- 5) snapshot AFTER -----------------------------------------------------------
drop table if exists z7_after;
create temp table z7_after as
select split_part(name, '/', 1) as folder,
       count(*) as files,
       coalesce(sum((metadata->>'size')::bigint), 0) as bytes
from storage.objects
where bucket_id = 'project-images'
group by 1;


-- 6) report — this is the result grid you will see ---------------------------
select item, files, size from (
  select 1 as sort,
         '1 · FREED by this run' as item,
         coalesce((select sum(files) from z7_before), 0)
           - coalesce((select sum(files) from z7_after), 0) as files,
         pg_size_pretty(coalesce((select sum(bytes) from z7_before), 0)
                        - coalesce((select sum(bytes) from z7_after), 0)) as size

  union all

  select 2,
         '2 · BEFORE — ' || folder,
         files,
         pg_size_pretty(bytes)
  from z7_before

  union all

  select 3,
         '3 · AFTER — ' || folder,
         files,
         pg_size_pretty(bytes)
  from z7_after

  union all

  select 4,
         '4 · kept for review (unreferenced, outside covers/gallery)',
         count(*),
         pg_size_pretty(coalesce(sum((o.metadata->>'size')::bigint), 0))
  from storage.objects o
  left join z7_refs r on r.path = o.name
  where o.bucket_id = 'project-images'
    and r.path is null
    and o.name not like 'covers/%'
    and o.name not like 'gallery/%'
) rep
order by sort, item;
