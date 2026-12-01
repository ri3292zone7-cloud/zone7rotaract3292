-- ============================================================================
-- Zone 7 — storage SLIM (2026-12-01). Tiered, self-limiting, reversible in intent
-- (deleted files are gone, but the site's gallery arrays are rewritten so no
-- broken images ever render).
--
-- PASTE ORDER
--   1. Run database/storage-audit-20261201.sql first and read the grid.
--   2. Run THIS file with do_delete = false  -> simulation, deletes nothing.
--   3. If the simulation shows the right amount, set do_delete = true and run.
--
-- WHAT IT TOUCHES
--   · unreferenced orphans in covers/ and gallery/            (always safe)
--   · gallery photos of district-imported projects, tail-first, oldest project
--     first, never the FIRST gallery photo, never a cover
--   · covers/, board photos, leadership photos, zrrs photos, misc/ uploads are
--     never deleted
--
-- WHAT IT DOES NOT DO
--   · no recompression (needs the Storage API, which answers 402 right now)
--   · no deletion of referenced duplicates (those need a reference-rewrite pass)
-- ============================================================================
set storage.allow_delete_query = 'true';

-- ---------------------------------------------------------------------------
-- CONFIG — the only two knobs
-- ---------------------------------------------------------------------------
drop table if exists z7_cfg;
create temp table z7_cfg as
select (750::bigint * 1024 * 1024) as target_bytes,   -- stop once the bucket is this small
       false                       as do_delete,      -- false = simulate only
       2024                        as protect_year;    -- projects dated >= this keep everything

-- ---------------------------------------------------------------------------
-- 1) REFERENCE INDEX — every path the app renders
-- ---------------------------------------------------------------------------
drop table if exists z7_refs;
create temp table z7_refs as
select distinct path from (
  select (regexp_match(p.cover, '/project-images/([^"\\]+)$'))[1] as path
  from projects p
  where p.cover like '%/project-images/%'

  union

  select (regexp_match(g, '/project-images/([^"\\]+)$'))[1]
  from projects p, jsonb_array_elements_text(coalesce(p.gallery, '[]'::jsonb)) as g
  where jsonb_typeof(coalesce(p.gallery, '[]'::jsonb)) = 'array'
    and g like '%/project-images/%'

  union

  select (regexp_match(m->>'photo', '/project-images/([^"\\]+)$'))[1]
  from club_profiles cp, jsonb_array_elements(coalesce(cp.board, '[]'::jsonb)) as m
  where jsonb_typeof(coalesce(cp.board, '[]'::jsonb)) = 'array'
    and m->>'photo' like '%/project-images/%'

  union

  select (regexp_match(l.photo, '/project-images/([^"\\]+)$'))[1]
  from leadership l
  where l.photo like '%/project-images/%'

  union

  select (regexp_match(z.photo, '/project-images/([^"\\]+)$'))[1]
  from zrrs z
  where z.photo like '%/project-images/%'
) u
where path is not null;

do $$
begin
  if (select count(*) from z7_refs) < 50 then
    raise exception 'Only % referenced paths found — aborting before anything is deleted.',
      (select count(*) from z7_refs);
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2) BEFORE
-- ---------------------------------------------------------------------------
drop table if exists z7_before;
create temp table z7_before as
select count(*) as files, coalesce(sum((metadata->>'size')::bigint), 0) as bytes
from storage.objects where bucket_id = 'project-images';

-- ---------------------------------------------------------------------------
-- 3) TIER 1 — unreferenced orphans in covers/ and gallery/
-- ---------------------------------------------------------------------------
drop table if exists z7_del;
create temp table z7_del (name text primary key, bytes bigint, tier int);

insert into z7_del (name, bytes, tier)
select o.name, coalesce((o.metadata->>'size')::bigint, 0), 1
from storage.objects o
where o.bucket_id = 'project-images'
  and (o.name like 'covers/%' or o.name like 'gallery/%')
  and not exists (select 1 from z7_refs r where r.path = o.name);

drop table if exists z7_t1;
create temp table z7_t1 as select count(*) files, coalesce(sum(bytes), 0) bytes from z7_del;

-- ---------------------------------------------------------------------------
-- 4) TIER 2 — gallery photos beyond the cap, tail-first, oldest project first
--    Only district-imported galleries and only projects older than protect_year.
-- ---------------------------------------------------------------------------
drop table if exists z7_cand;
create temp table z7_cand as
with proj as (
  select (regexp_match(p.cover, '/project-images/covers/d3292-([0-9]+)-0\.jpg$'))[1]::bigint as did,
         max(coalesce((select max(m[1]::int)
                         from regexp_matches(coalesce(p.date, ''), '([12][0-9]{3})', 'g') as m), 0)) as yr
  from projects p
  where p.cover like '%/project-images/covers/d3292-%'
  group by 1
)
select o.name,
       coalesce((o.metadata->>'size')::bigint, 0) as bytes,
       (regexp_match(o.name, '^gallery/d3292-([0-9]+)-([0-9]+)\.jpg$'))[1]::bigint as did,
       (regexp_match(o.name, '^gallery/d3292-([0-9]+)-([0-9]+)\.jpg$'))[2]::int as idx,
       pr.yr
from storage.objects o
join proj pr
  on pr.did = (regexp_match(o.name, '^gallery/d3292-([0-9]+)-([0-9]+)\.jpg$'))[1]::bigint
where o.bucket_id = 'project-images'
  and o.name ~ '^gallery/d3292-[0-9]+-[0-9]+\.jpg$'
  and (regexp_match(o.name, '^gallery/d3292-([0-9]+)-([0-9]+)\.jpg$'))[2]::int >= 2
  and pr.yr between 1 and (select protect_year - 1 from z7_cfg);

-- how much room is left after tier 1
drop table if exists z7_budget;
create temp table z7_budget as
select greatest((select bytes from z7_before)
                - (select coalesce(sum(bytes), 0) from z7_del)
                - (select target_bytes from z7_cfg), 0) as remaining;

-- fill the remaining budget, richest/oldest galleries first
drop table if exists z7_ranked;
create temp table z7_ranked as
select name, bytes,
       sum(bytes) over (order by yr asc, idx desc, name asc) as cum
from z7_cand;

insert into z7_del (name, bytes, tier)
select name, bytes, 2
from z7_ranked
where cum <= (select remaining from z7_budget)
  and name not in (select name from z7_del);

drop table if exists z7_t2;
create temp table z7_t2 as
select count(*) files, coalesce(sum(bytes), 0) bytes from z7_del where tier = 2;

-- ---------------------------------------------------------------------------
-- 5) DELETE (only when do_delete)
-- ---------------------------------------------------------------------------
delete from storage.objects o
using z7_del d
where (select do_delete from z7_cfg)
  and o.bucket_id = 'project-images'
  and o.name = d.name;

-- ---------------------------------------------------------------------------
-- 6) REWRITE projects.gallery so no deleted URL is ever requested
-- ---------------------------------------------------------------------------
drop table if exists z7_trimmed;
create temp table z7_trimmed as
select p.id
from projects p
where (select do_delete from z7_cfg)
  and exists (
    select 1
    from jsonb_array_elements_text(coalesce(p.gallery, '[]'::jsonb)) u
    where exists (
      select 1 from z7_del d
      where right(u, length(d.name) + 1) = '/' || d.name
    )
  );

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

-- ---------------------------------------------------------------------------
-- 7) AFTER + REPORT (one grid)
-- ---------------------------------------------------------------------------
drop table if exists z7_after;
create temp table z7_after as
select count(*) as files, coalesce(sum((metadata->>'size')::bigint), 0) as bytes
from storage.objects where bucket_id = 'project-images';

select item, files, size from (
  select 1 as sort, '1 · mode' as item,
         null::bigint as files,
         case when (select do_delete from z7_cfg)
              then 'LIVE — deleted' else 'SIMULATION — nothing deleted' end as size

  union all
  select 2, '2 · bucket BEFORE', files, pg_size_pretty(bytes) from z7_before

  union all
  select 3, '3 · tier 1 — orphans selected', files, pg_size_pretty(bytes) from z7_t1

  union all
  select 4, '4 · tier 2 — old gallery tails selected', files, pg_size_pretty(bytes) from z7_t2

  union all
  select 5, '5 · TOTAL selected',
         count(*), pg_size_pretty(coalesce(sum(bytes), 0)) from z7_del

  union all
  select 6, '6 · bucket AFTER', files, pg_size_pretty(bytes) from z7_after

  union all
  select 7, '7 · projects trimmed (gallery arrays rewritten)', count(*), '-'
  from z7_trimmed

  union all
  select 8, '8 · still above target?',
         null::bigint,
         case when (select bytes from z7_after) > (select target_bytes from z7_cfg)
              then 'yes — rerun after the next month of sync, or lower protect_year'
              else 'no' end

  union all
  select 9, '9 · folder after — ' || folder, files, pg_size_pretty(bytes)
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
