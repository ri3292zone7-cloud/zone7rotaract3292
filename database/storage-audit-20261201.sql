-- ============================================================================
-- Zone 7 — storage AUDIT (2026-12-01). READ-ONLY: deletes nothing, writes nothing.
-- Paste the whole file into Supabase -> SQL Editor -> Run.
--
-- Supabase shows only the LAST result set, so everything is folded into ONE
-- grid (sort, item, files, size). Read it top to bottom.
--
-- Why this exists: the REST + Storage APIs answer 402 while the Free plan is
-- over quota, so the only way to see inside the bucket is the management plane
-- (SQL Editor). This script answers: what is big, what is duplicated, what is
-- orphaned, and how much a photo cap would actually free.
-- ============================================================================

with obj as (
  select o.name,
         split_part(o.name, '/', 1) as folder,
         coalesce((o.metadata->>'size')::bigint, 0) as bytes,
         nullif(o.metadata->>'etag', '') as etag
  from storage.objects o
  where o.bucket_id = 'project-images'
),

-- every storage path the application actually references
refs as (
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
  where path is not null
),

tot as (
  select count(*) files, coalesce(sum(bytes), 0) bytes from obj
),

fold as (
  select folder, count(*) files, coalesce(sum(bytes), 0) bytes
  from obj group by 1
),

orph as (
  select count(*) files, coalesce(sum(o.bytes), 0) bytes
  from obj o
  where not exists (select 1 from refs r where r.path = o.name)
),

dup as (
  select count(*) groups,
         coalesce(sum(n), 0) files,
         coalesce(sum((n - 1)::numeric * bytes / n), 0)::bigint reclaim_bytes
  from (
    select etag, count(*) n, sum(bytes) bytes
    from obj
    where etag is not null
    group by etag
    having count(*) > 1
  ) d
),

-- district-imported galleries: covers/d3292-<id>-0.jpg + gallery/d3292-<id>-<n>.jpg
proj as (
  select (regexp_match(p.cover, '/project-images/covers/d3292-([0-9]+)-0\.jpg$'))[1]::bigint as did,
         max(coalesce((select max(m[1]::int)
                         from regexp_matches(coalesce(p.date, ''), '([12][0-9]{3})', 'g') as m), 0)) as yr
  from projects p
  where p.cover like '%/project-images/covers/d3292-%'
  group by 1
),

gal as (
  select o.name,
         o.bytes,
         (regexp_match(o.name, '^gallery/d3292-([0-9]+)-([0-9]+)\.jpg$'))[1]::bigint as did,
         (regexp_match(o.name, '^gallery/d3292-([0-9]+)-([0-9]+)\.jpg$'))[2]::int as idx
  from obj o
  where o.name ~ '^gallery/d3292-[0-9]+-[0-9]+\.jpg$'
),

gal_yr as (
  select coalesce(p.yr, 0) as yr, count(*) files, coalesce(sum(g.bytes), 0) bytes
  from gal g
  left join proj p on p.did = g.did
  group by 1
),

caps as (
  select cap,
         coalesce(sum(case when g.idx > cap then 1 else 0 end), 0) as files,
         coalesce(sum(case when g.idx > cap then g.bytes else 0 end), 0) as bytes
  from gal g
  join proj p on p.did = g.did
  cross join (values (2), (3), (4), (5)) as c(cap)
  group by cap
),

caps_protected as (
  select cap,
         coalesce(sum(case when g.idx > cap then 1 else 0 end), 0) as files,
         coalesce(sum(case when g.idx > cap then g.bytes else 0 end), 0) as bytes
  from gal g
  join proj p on p.did = g.did
  cross join (values (2), (3), (4), (5)) as c(cap)
  where p.yr between 1 and 2023   -- the "keep 2024+" rule; unknown dates stay safe
  group by cap
),

big as (
  select name, bytes
  from obj
  order by bytes desc
  limit 12
),

buck as (
  select bucket_id, count(*) files,
         coalesce(sum((metadata->>'size')::bigint), 0) bytes
  from storage.objects
  group by 1
)

select item, files, size from (
  -- 0 -----------------------------------------------------------------------
  select 0 as sort, '0 · bucket — ' || bucket_id, files, pg_size_pretty(bytes)
  from buck

  -- 1 -----------------------------------------------------------------------
  union all
  select 1, '1 · BUCKET TOTAL (project-images)',
         files, pg_size_pretty(bytes)
  from tot

  -- 2 -----------------------------------------------------------------------
  union all
  select 2, '2 · by folder — ' || folder, files, pg_size_pretty(bytes)
  from fold

  -- 3 -----------------------------------------------------------------------
  union all
  select 3, '3 · unreferenced orphans (safe to delete)', files, pg_size_pretty(bytes)
  from orph

  union all
  select 4, '4 · duplicate copies (same etag) — ' || groups || ' groups',
         files, pg_size_pretty(reclaim_bytes)
  from dup

  union all
  select 5, '5 · TOTAL referenced by the DB', count(*), '-'
  from refs

  -- 6: gallery bytes by project year ---------------------------------------
  union all
  select 6, '6 · gallery bytes — projects dated ' ||
            case when yr = 0 then 'unknown' else yr::text end,
         files, pg_size_pretty(bytes)
  from gal_yr

  -- 7: what a per-project photo cap would free (all years) -----------------
  union all
  select 7, '7 · cap galleries at ' || cap || ' photos (all years)',
         files, pg_size_pretty(bytes)
  from caps

  -- 8: same cap, honouring the keep-2024+ rule ----------------------------
  union all
  select 8, '8 · cap galleries at ' || cap || ' (pre-2024 only)',
         files, pg_size_pretty(bytes)
  from caps_protected

  -- 9: biggest single files ------------------------------------------------
  union all
  select 9, '9 · largest file — ' || name, null::bigint, pg_size_pretty(bytes)
  from big
) rep
order by sort, size, item;
