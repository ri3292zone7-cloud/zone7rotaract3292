-- ============================================================================
-- Zone 7 — trim PRE-2024 gallery photos so the bucket drops below the quota
-- 2026-11-02 · run AFTER storage-cleanup-20261102.sql
-- ----------------------------------------------------------------------------
-- Rule: projects dated 2024 or later keep ALL their photos, and every project
-- keeps its cover. Only galleries of projects dated 2023 or earlier are
-- trimmed: their 4th+ photos go first, then their 2nd/3rd photos if the
-- 700 MB target still isn't met. The first gallery photo of a project is
-- never deleted. Deleted URLs are stripped from projects.gallery in the
-- same run, so the site won't show broken images.
-- ============================================================================
set storage.allow_delete_query = 'true';

-- target bucket size: 700 MB — lower it to lift the restriction sooner
drop table if exists z7_cfg;
create temp table z7_cfg as
select (700::bigint * 1024 * 1024) as target_bytes;

-- 1) bucket BEFORE -----------------------------------------------------------
drop table if exists z7_before;
create temp table z7_before as
select count(*) as files,
       coalesce(sum((metadata->>'size')::bigint), 0) as bytes
from storage.objects
where bucket_id = 'project-images';

-- 2) candidates: gallery photos of projects dated 2023 or earlier ------------
--    one row per district (a district's date = its latest year token, so
--    "2023-2024" style dates count as 2024 and stay untouched)
drop table if exists z7_cand;
create temp table z7_cand as
with proj as (
  select (regexp_match(p.cover, '/project-images/covers/d3292-([0-9]+)-0\.jpg$'))[1]::bigint as did,
         max((select max(m[1]::int)
                from regexp_matches(coalesce(p.date, ''), '([12][0-9]{3})', 'g') as m)) as yr
  from projects p
  where p.cover like '%/project-images/covers/d3292-%'
  group by 1
),
gal as (
  select o.name,
         (o.metadata->>'size')::bigint as bytes,
         (regexp_match(o.name, '^gallery/d3292-([0-9]+)-([0-9]+)\.jpg$'))[1]::bigint as did,
         (regexp_match(o.name, '^gallery/d3292-([0-9]+)-([0-9]+)\.jpg$'))[2]::int as idx
  from storage.objects o
  where o.bucket_id = 'project-images'
    and o.name ~ '^gallery/d3292-[0-9]+-[0-9]+\.jpg$'
)
select g.name, g.bytes, g.did, g.idx
from gal g
join proj p on p.did = g.did
where p.yr is not null
  and p.yr <= 2023
  and g.idx > 1;                       -- the first gallery photo always stays

drop table if exists z7_pool;
create temp table z7_pool as
select count(*) as files,
       coalesce(sum(bytes), 0) as bytes,
       count(distinct did) as projects
from z7_cand;

-- 3) pick photos: tail photos (4th+) of every old project first, then their
--    2nd/3rd photos; oldest project first; stop at the target ----------------
drop table if exists z7_del;
create temp table z7_del as
with ranked as (
  select name, bytes,
         sum(bytes) over (order by case when idx >= 4 then 1 else 2 end,
                                   did asc, idx desc, name asc) as cum
  from z7_cand
)
select name, bytes
from ranked
where cum <= greatest(
        (select bytes from z7_before)
          - (select target_bytes from z7_cfg),
        0);

-- 4) delete those storage rows ----------------------------------------------
delete from storage.objects o
using z7_del d
where o.bucket_id = 'project-images'
  and o.name = d.name;

-- 5) remember which projects lose photos (before gallery is rewritten) ------
drop table if exists z7_trimmed;
create temp table z7_trimmed as
select p.id
from projects p
where exists (
  select 1
  from jsonb_array_elements_text(coalesce(p.gallery, '[]'::jsonb)) u
  where exists (
    select 1 from z7_del d
    where right(u, length(d.name) + 1) = '/' || d.name
  )
);

-- 6) strip the deleted URLs from projects.gallery ---------------------------
update projects p
set gallery = coalesce((
      select jsonb_agg(u order by ord)
      from jsonb_array_elements_text(coalesce(p.gallery, '[]'::jsonb))
           with ordinality as t(u, ord)
      where not exists (
        select 1 from z7_del d
        where right(u, length(d.name) + 1) = '/' || d.name
      )
    ), '[]'::jsonb)
where p.id in (select id from z7_trimmed);

-- 7) report -----------------------------------------------------------------
select item, files, size from (
  select 1 as sort,
         '1 · bucket BEFORE' as item,
         files, pg_size_pretty(bytes) as size
  from z7_before

  union all

  select 2,
         '2 · pre-2024 gallery pool (' || projects || ' projects)',
         files, pg_size_pretty(bytes)
  from z7_pool

  union all

  select 3,
         '3 · deleted (2024+ galleries untouched)',
         count(*), pg_size_pretty(coalesce(sum(bytes), 0))
  from z7_del

  union all

  select 4,
         '4 · bucket AFTER',
         count(*), pg_size_pretty(coalesce(sum((metadata->>'size')::bigint), 0))
  from storage.objects
  where bucket_id = 'project-images'

  union all

  select 5,
         '5 · projects trimmed', count(*), '-'::text
  from z7_trimmed

  union all

  select 6,
         '6 · folder after — ' || folder, files, pg_size_pretty(bytes)
  from (
    select split_part(name, '/', 1) as folder,
           count(*) as files,
           coalesce(sum((metadata->>'size')::bigint), 0) as bytes
    from storage.objects
    where bucket_id = 'project-images'
    group by 1
  ) f
) rep
order by sort, item;
