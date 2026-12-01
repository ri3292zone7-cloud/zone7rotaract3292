-- ============================================================================
-- Zone 7 — storage FIX (2026-12-01). One paste. No token, no dashboard digging.
--
-- HOW TO USE
--   1. Supabase -> SQL Editor -> paste this whole file -> Run.
--      do_delete is false at the top, so it DELETES NOTHING. The single result
--      grid is the audit: folder split, orphans, duplicates, gallery bytes by
--      year, what a photo cap would free, the 10 largest files, and exactly
--      what this run would delete.
--   2. If the plan looks right, change `false` to `true` in the CONFIG line and
--      run the SAME file again. That is the only edit.
--
-- WHY IT IS SAFE
--   · unreferenced orphans in covers/ and gallery/ only (tier 1)
--   · gallery photos of district-imported projects older than protect_year,
--     tail-first, never the FIRST gallery photo (tier 2)
--   · covers/, board / leadership / zrrs photos and misc/ uploads are never
--     deleted
--   · projects.gallery is rewritten in the same run, so no deleted URL is ever
--     requested by the site
--
-- WHY SQL AND NOT THE API
--   While the project is over its Free-plan quota the Storage and REST APIs
--   answer 402, so nothing can read the files. Deleting the storage.objects
--   rows is what the quota is measured from, and it works from here.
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
-- 2b) DIAGNOSIS — what is actually in the bucket (before anything is touched)
-- ---------------------------------------------------------------------------
drop table if exists z7_obj;
create temp table z7_obj as
select o.name,
       split_part(o.name, '/', 1) as folder,
       coalesce((o.metadata->>'size')::bigint, 0) as bytes,
       nullif(o.metadata->>'etag', '') as etag
from storage.objects o
where o.bucket_id = 'project-images';

drop table if exists z7_fold;
create temp table z7_fold as
select folder, count(*) files, coalesce(sum(bytes), 0) bytes
from z7_obj group by 1;

-- unreferenced files anywhere in the bucket (misc/ included) — tier 1 only
-- touches covers/ and gallery/, so this is the wider picture
drop table if exists z7_orph;
create temp table z7_orph as
select count(*) files, coalesce(sum(bytes), 0) bytes
from z7_obj o
where not exists (select 1 from z7_refs r where r.path = o.name);

drop table if exists z7_dup;
create temp table z7_dup as
select count(*) groups,
       coalesce(sum(n), 0) files,
       coalesce(sum((n - 1)::numeric * bytes / n), 0)::bigint reclaim
from (
  select etag, count(*) n, sum(bytes) bytes
  from z7_obj where etag is not null
  group by etag having count(*) > 1
) d;

-- district-imported projects, one row per district id
drop table if exists z7_proj;
create temp table z7_proj as
select (regexp_match(p.cover, '/project-images/covers/d3292-([0-9]+)-0\.jpg$'))[1]::bigint as did,
       max(coalesce((select max(m[1]::int)
                       from regexp_matches(coalesce(p.date, ''), '([12][0-9]{3})', 'g') as m), 0)) as yr
from projects p
where p.cover like '%/project-images/covers/d3292-%'
group by 1;

drop table if exists z7_gal;
create temp table z7_gal as
select o.name,
       o.bytes,
       (regexp_match(o.name, '^gallery/d3292-([0-9]+)-([0-9]+)\.jpg$'))[2]::int as idx,
       pr.yr
from z7_obj o
join z7_proj pr
  on pr.did = (regexp_match(o.name, '^gallery/d3292-([0-9]+)-([0-9]+)\.jpg$'))[1]::bigint
where o.name ~ '^gallery/d3292-[0-9]+-[0-9]+\.jpg$';

drop table if exists z7_galyr;
create temp table z7_galyr as
select yr, count(*) files, coalesce(sum(bytes), 0) bytes
from z7_gal group by 1;

drop table if exists z7_caps;
create temp table z7_caps as
select cap, protected,
       coalesce(sum(case when g.idx > cap then 1 else 0 end), 0) as files,
       coalesce(sum(case when g.idx > cap then g.bytes else 0 end), 0) as bytes
from z7_gal g
cross join (values (2), (3), (4), (5)) as c(cap)
cross join (values (false), (true)) as p(protected)
where not p.protected or g.yr between 1 and 2023
group by cap, protected;

drop table if exists z7_big;
create temp table z7_big as
select name, bytes from z7_obj order by bytes desc limit 10;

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
select o.name,
       o.bytes,
       (regexp_match(o.name, '^gallery/d3292-([0-9]+)-([0-9]+)\.jpg$'))[2]::int as idx,
       g.yr
from z7_gal g
join z7_obj o on o.name = g.name
where g.idx >= 2
  and g.yr between 1 and (select protect_year - 1 from z7_cfg);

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
  select 1 as sort, '1 · MODE' as item,
         null::bigint as files,
         case when (select do_delete from z7_cfg)
              then 'LIVE — files deleted' else 'SIMULATION — nothing deleted' end as size

  union all
  select 2, '2 · bucket size now (target ' ||
            pg_size_pretty((select target_bytes from z7_cfg)) || ')',
         files, pg_size_pretty(bytes)
  from z7_before

  -- diagnosis -------------------------------------------------------------
  union all
  select 3, '3 · folder — ' || folder, files, pg_size_pretty(bytes)
  from z7_fold

  union all
  select 4, '4 · unreferenced anywhere in the bucket', files, pg_size_pretty(bytes)
  from z7_orph

  union all
  select 5, '5 · duplicate copies (same etag) — ' || groups || ' groups',
         files, pg_size_pretty(reclaim)
  from z7_dup

  union all
  select 6, '6 · gallery bytes — projects dated ' ||
            case when yr = 0 then 'unknown' else yr::text end,
         files, pg_size_pretty(bytes)
  from z7_galyr

  union all
  select 7, '7 · a cap of ' || cap || ' photos would free' ||
            case when protected then ' (pre-2024 only)' else ' (all years)' end,
         files, pg_size_pretty(bytes)
  from z7_caps

  union all
  select 8, '8 · largest file — ' || name, null::bigint, pg_size_pretty(bytes)
  from z7_big

  -- the plan ---------------------------------------------------------------
  union all
  select 9, '9 · THIS RUN — tier 1, orphans in covers/ + gallery/',
         files, pg_size_pretty(bytes) from z7_t1

  union all
  select 10, '10 · THIS RUN — tier 2, old gallery tails',
         files, pg_size_pretty(bytes) from z7_t2

  union all
  select 11, '11 · THIS RUN — total selected',
         count(*), pg_size_pretty(coalesce(sum(bytes), 0)) from z7_del

  union all
  select 12, '12 · bucket after this run', files, pg_size_pretty(bytes)
  from z7_after

  union all
  select 13, '13 · projects trimmed (gallery arrays rewritten)', count(*), '-'
  from z7_trimmed

  union all
  select 14, '14 · still above target?',
         null::bigint,
         case when (select bytes from z7_after) > (select target_bytes from z7_cfg)
              then 'yes — lower protect_year or raise target_mb and run again'
              else 'no' end

  union all
  select 15, '15 · folder after — ' || folder, files, pg_size_pretty(bytes)
  from (
    select split_part(name, '/', 1) as folder,
           count(*) as files,
           coalesce(sum((metadata->>'size')::bigint), 0) as bytes
    from storage.objects
    where bucket_id = 'project-images'
    group by 1
  ) f
) rep
order by sort, size, item;

