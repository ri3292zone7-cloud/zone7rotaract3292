# District → Zone 7 sync (ongoing)

The district software (my.rotaract3292.org) has no webhooks, so new Zone 7
reports are pulled on a schedule. One command does everything:

```powershell
cd 'D:\6) Obsidian\Rotaract Zone 7\Website\zone7rotaract3292-main\zone7rotaract3292-main\sync'
python3 sync_district.py
```

What it does (read-only on the district side, writes only to Zone 7 Supabase):
1. Authenticates portably (`district_auth`: probe saved cookies, else
   email/password login — no api-anything, no Windows-only calls, so the
   same code runs on a PC and on GitHub Actions).
2. Lists Zone VII reports newest-first, takes ids above `district-sync-state.json → last_seen_id`.
3. Keeps rows from the 9 Zone 7 clubs of ANY Rotary Year (`keep_row_any_ry`); everything else is logged and skipped. Older years land in the Archive automatically (RY is derived from the project date).
4. Fetches each detail page, parses fields + report images (`district_parse.py`).
5. Downloads images, shrinks (cover ≤1280px q0.75, gallery ≤960px q0.70, at most
   4 gallery images per report — `Z7_MAX_GALLERY` overrides), uploads to Supabase
   storage `project-images/{covers,gallery}/d3292-{id}-{n}.jpg`. The ladder in
   `sync_district.py` degrades quality and finally stops media as the rolling
   35-day upload budget fills.
6. Upserts the project row (`on_conflict=id`, so re-runs never duplicate). The district report number (from the synced id `<slug>-d3292-<reportId>`) is the only project number shown — no locally minted codes are created.
7. Advances the watermark — but never past a report that failed for a transient
   reason (network, DNS, upload). The watermark is held just below the lowest
   failed id, and rows already in Supabase are skipped, so the retry is cheap.
   Out-of-scope rows still advance the watermark (logged to stdout).
8. Rechecks the **current Rota Year** for edits: every in-scope report of the
   current RY is re-read and compared with a fingerprint (text hash + source
   media urls) stored in `district-sync-state.json`. Unchanged reports are
   skipped; edited text is updated in place; changed images are rehosted only
   for what changed (same storage budget ladder). Past-year reports are not
   rechecked automatically. `--no-recheck` skips this pass.

## Repair: import specific reports (gap from a failed run)

```powershell
# local
python3 sync_district.py --ids 62283,62282,62281
```

Or Actions tab → **District sync** → Run workflow → put ids in the `ids` box.
Repair mode ignores the watermark and leaves it untouched; it re-fetches each
report by id, rehosts its media within the same budget ladder, and upserts.
An audit run (`district-audit.yml`) prints the ids missing from Supabase.

## Club profiles: mission / vision / goals / BOD (`sync_clubs.py`)

```powershell
python3 sync_clubs.py --dry-run   # report only, writes nothing
python3 sync_clubs.py             # apply
```

Runs nightly right after the project sync (own workflow step,
`continue-on-error`, so it can never block project imports). Sources
(verified live 2026-12-14): roster `GET /software/api/clubsList`, each
club's profile page `/software/clubs/{id}` (vision + goals timeline),
and `GET /software/api/membersList?query[ZoneID]=7` (designations +
portraits). **Vision/goals** merge is **fill-missing-only**: a club's own
website text (about, vision, goals) is never overwritten; the portal fills
blanks and creates rows for clubs with none. The **board** is different
(policy agreed 2026-12-17): it is *derived nightly from the portal roster*
(`derive_board`) — Active members with a real designation become officers
(plain designations and honorary posts — Past President, Club Advisor,
Charter Member — excluded), portal names/roles/photos win, and a new
president on the portal reaches the site with no manual edits. Entries for
people *not* on the portal roster (manual extras added in Club Admin) are
kept; an empty fetch or zero officers leaves the board untouched, so a
portal outage can never blank it. The same run also regenerates
`data/members-zone7.json` (privacy-safe fields only — name, club, role,
photo, joined/year; storage photos only, never portal URLs or private
fields), which the workflow commits back with the watermark.
Portal-hosted photos are rehosted into Supabase storage
(`project-images/members/…`, reused by board officers) because the portal
serves them with a same-site CORP header that browsers block cross-site —
use `python3 sync_clubs.py --rehost-only` to repair photo URLs without a
portal login (images are public GETs server-side). Merge rules are
unit-tested in `test_sync_clubs.py`. Note: local api-anything sessions
expire within hours; GitHub Actions re-logs-in with env credentials
every run, so the schedule is unaffected.

## District Overview: theme / team / vision (`sync_district_info.py`)

```powershell
python3 sync_district_info.py --dry-run   # report only, writes nothing
python3 sync_district_info.py             # apply
```

Runs nightly after the club-profile sync and keeps the District Overview
page year-proof. Source is the official district site
`rotaract3292.org` (public, no login): the homepage (theme, RI president,
DRR / DRR-E / IPDRR / DG cards), `leaders.html` (the full committee,
ZRRs by zone) and `resources.html` (document links; the Vision/Mission/
Goals PDF is discovered **by title**, never by a year-stamped filename).
Output is `data/district-info.json`, committed back by the workflow and
rendered by `district-overview.html` at runtime (the page's embedded
snapshot is the fallback when the file is missing).

Fully-automatic safety: a run writes only when the theme parses, a DRR is
found and at least 20 leader cards were read; within the same Rotary year
a field that fails to parse keeps its last good value; on a new year,
year-scoped fields are replaced only by successful parses (a failed one
is omitted so the page says "not published yet" rather than showing last
year's data) while documents carry over. The budget is not on the
district site: the embedded RY 2026-27 budget renders only for that year,
and a newer year shows the district financial documents instead.

## Audit: compare the portal with Supabase (read-only)

`.github/workflows/district-audit.yml` walks every Zone VII page and reports,
per Rotary Year and per club, what the district has versus what Supabase has,
plus the newest rows and the exact missing ids. It writes nothing anywhere.
Run it from the Actions tab (Workflow → District audit → Run workflow) and read
the job summary, or locally with `python3 portal_audit.py` when a district
session / credentials file exists.

## Full-history backfill (every Rotary Year → Archive)

One-shot, resume-safe (re-run it freely — finished reports are skipped via
Supabase id check + local jsonl files). Requires a fresh district session first:

```powershell
cd 'D:\6) Obsidian\Rotaract Zone 7\Website\wt-district-reports-import\sync'
api-anything login rotaract3292
python3 backfill_all_years.py > backfill-run.log 2>&1
```
(one-shot helpers live next to the sync modules; run them from `sync/`).

Phase 1 paginates ALL Zone VII list pages (~230, a few minutes) and keeps
in-scope clubs of any RY → `district-extract-all-years.jsonl`. Phase 2 fetches
each detail page → `district-details-all-years.jsonl`. Phase 3 parses, rehosts
images, and upserts every missing report (logs to `backfill-log.csv`). The 44
already-imported RY 2026-27 reports are detected in Supabase and skipped.
Expect tens of minutes for a few hundred reports (polite delays throughout).

Seed after the first import — the watermark is the max district id seen:

```powershell
python3 -c "import json; rows=[json.loads(l) for l in open('district-extract-2026-27.jsonl',encoding='utf-8')]; print(max(r['id'] for r in rows))"
```

then write it into `district-sync-state.json`:

```json
{ "last_seen_id": <that number>, "last_run": null, "total_synced": 44 }
```

## Schedule — AUTOMATIC via GitHub (primary)

`.github/workflows/district-sync.yml` runs `sync/sync_district.py` **daily
21:00 NPT** plus on-demand ("Run workflow" in the Actions tab).
No AI agent, no local PC needed. The watermark
(`sync/district-sync-state.json`, tracked) is committed back after every
successful run, so runs stay incremental. The live site reads Supabase
directly, so synced reports appear within minutes — no redeploy.

One-time setup (do this once):
1. Create a **dedicated automation-only** district account (read Zone VII
   reports; never log it in anywhere else, or its cookies die early).
2. Repo Settings → Secrets and variables → Actions → add
   `DISTRICT_EMAIL` and `DISTRICT_PASSWORD`.
3. Actions tab → District sync → Run workflow → watch it go green.

### Credentials for local runs (never commit these)

`district_auth` reads, in order: `DISTRICT_EMAIL` / `DISTRICT_PASSWORD`
env vars, else `sync/district-credentials.json` (gitignored):

```json
{ "email": "automation@example.com", "password": "..." }
```

A successful credentialed login refreshes the api-anything session file
too, so the old `api-anything call` path keeps working as a fallback.

### Local fallback (Windows Task Scheduler)

Job **`Zone7 District Sync`**: every **Sunday 21:00**, runs `run-sync.ps1`
in this folder (logs to `sync/sync-scheduled.log`). Keep it enabled until
the Action has gone green twice, then disable it — two writers advancing
separate watermarks would confuse the state (both are idempotent on
upserts, but the file watermark only tracks one of them).
Verify anytime with `schtasks /query /tn 'Zone7 District Sync'`.
Run on demand between Sundays:

```powershell
.\run-sync.ps1
```

## Media: project galleries served from the repo

Project galleries no longer live only in Supabase Storage. They are copied
into `media/projects/` and served from the same Vercel deployment, because
`vercel.json` already serves `/media/**` with a cache header (one year,
`immutable`, for this folder).

Files are named after their content hash (`<sha256[:16]>.jpg`). That makes the
import idempotent, deduplicates repeats, and means a URL can never point at
different bytes. Nothing is deleted from Supabase by these commands except in
the last step, which refuses to run unless every object it would remove is
already on disk.

```powershell
cd sync
python import_media_to_repo.py --report      # how many gallery objects, per scope
python import_media_to_repo.py --download    # fetch into media/projects/
python import_media_to_repo.py --verify      # every DB image resolves to a local file
python import_media_to_repo.py --verify --online   # ...and returns 200 from the live site
python import_media_to_repo.py --apply       # rewrite projects.gallery to /media/projects/...
python import_media_to_repo.py --delete      # last: drop the migrated objects from the bucket
```

- `sync/media-map.json` is the rollback record: original storage path → repo
  path. Keep it. Restoring a URL only needs a reverse `--apply`.
- The scope flag selects what moves: `--scope gallery` (default) or
  `--scope covers`. Covers stay in Supabase unless you deliberately move them.
- Admin uploads still go to Supabase, so new photos work unchanged; the
  bucket grows again over time unless the import is re-run.
- To move the bytes to a CDN later, rewrite `/media/projects/(.*)` to
  jsDelivr in `vercel.json`. No database change is needed, because stored
  URLs are relative.

## Known limitations

- New reports only. Edits to already-synced reports don't resurface in the newest-first list and are NOT re-pulled — fix those in the Zone 7 admin panel.
- `RAC Baneshwor (OLD)` rows quarantine for a human decision (old vs new Baneshwor club).
- Reports from SAIM College / Mountaineering-Kathmandu (also Zone VII) are out of scope and skipped.
