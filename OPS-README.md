# OPS — Zone 7 Rotaract Website Runbook

Static site on Vercel + Supabase (Postgres + Storage). No build step, no server to
patch. The one-time operating checklist lives below; everything else is ~5 min/month.

## Current stack (RY 2026-27)

- **Hosting**: Vercel Free — pure static HTML/CSS/JS + 3 serverless functions in `/api`
- **Database**: Supabase Free (`pdlolyghlgztjrpxwytl`) — tables: projects, events,
  guides, club_profiles, barometer, leadership, zrrs, guest_requests,
  membership_applications. Storage bucket: `project-images`
- **Email**: `api/notify-request.js` — Gmail SMTP via nodemailer
- **AI**: `api/rota-gpt.js` — DeepSeek/Pollinations chat for the RotaGPT widget.
  Works without any key: `rota-gpt.js` answers instantly from the built-in
  knowledge base, then upgrades the same bubble with an LLM reply when Vercel
  has `DEEPSEEK_API_KEY` or `POLLINATIONS_API_KEY` set (get a key at
  enter.pollinations.ai; the current endpoint is `gen.pollinations.ai/v1/chat/completions`)

## Deploy (manual file upload — no git/CLI)

1. Edit files locally.
2. Upload changed files to the Vercel project dashboard (same paths as local repo).
3. Hard-refresh (`Ctrl+Shift+R`) or test in incognito — the browser cache hides changes.

## First-time / one-time setup (already done)

- `database/supabase_schema.sql` → run in Supabase SQL Editor (creates tables + RLS).
- **Migration 1** → run `database/supabase-migration-1-scalability.sql` in the SQL Editor
  (adds indexes, `guides.file_url`, unique `(club_slug, project_code)`).
- Vercel env vars for the API functions (Email, etc.).
- GitHub: add repo secret `SUPABASE_ANON_KEY` for the backup workflow.

## Scalability rules (why the code looks the way it does)

- PostgREST silently caps responses at **1,000 rows**. `zone7-data.js` therefore
  always passes `limit`/`offset`; lists on the site are capped by design
  (mosaic 400, carousel 12/club, gallery 80/club, club page 60, admin pager 25).
- Project numbers are the district portal's report id, parsed from district-synced
  project ids (`<slug>-d3292-<reportId>` → `#61129`) by `zone7DistrictRef()`.
  The legacy `projects.project_code` column is kept for history but is no longer
  written or displayed; admin-entered projects simply show no number.
- Project images and guide files are uploaded to Storage (URLs in the DB), never
  base64. Old guide rows still carry `file_data` and keep working.
- Deleting a project/guide also deletes its Storage objects (best effort).
- Analytics "Total Projects" uses an exact count header, so it stays correct
  beyond 1,000 rows (the per-club chart is capped at the 1,000 newest).

## Monthly checks (~5 min)

1. Supabase Dashboard → Database → Backups (PITR snapshot) — verify last backup.
2. Check `backups/` in GitHub if the weekly workflow ran (also covers table dumps).
3. Storage usage: Storage → project-images — if near 1 GB, compress/delete old images.
4. Scan Vercel Analytics/usage — confirm no runaway requests to `/api/*`.

## Storage: audit and trim (over-quota playbook)

The Free plan holds 1 GB, and the quota is enforced on the **billing-month GB-Hr
average** — not the instantaneous size. Once the project is over it, Storage and
REST answer `402 Payment Required`, so nothing can read the files, including
`recompress_storage.py`. Deleting `storage.objects` rows is what the quota is
measured from, and the SQL Editor still works.

### The path that needs no credentials

Paste **`database/storage-slim-20261201.sql`** into Supabase → SQL Editor → Run.

`do_delete` is `false` at the top, so it deletes nothing. The single result grid
is the diagnosis *and* the plan: folder split, unreferenced files, duplicate
copies by etag, gallery bytes by project year, what a 2/3/4/5-photo cap would
free (all years vs pre-2024 only), the 10 largest files, and exactly what the
run would remove.

If it looks right, change that one `false` to `true` and run the same file again.

Safety rails: only unreferenced orphans and *district-imported* gallery tails
(never the first gallery photo), never covers, board/leadership/zrrs photos or
`misc/` uploads, never projects dated `protect_year`+. `projects.gallery` is
rewritten in the same run, so the site never requests a deleted URL.

### Optional: the GitHub Action

`.github/workflows/storage-admin.yml` runs the same scripts through the
Management API (Actions → **Storage admin** → `audit` / `simulate` / `apply`).
It needs a repo secret `SUPABASE_ACCESS_TOKEN` (Supabase → Account → Access
Tokens). It is a convenience, not a requirement — the SQL paste above does the
same thing. Locally: `python sync/storage_admin.py --mode audit` with that
environment variable set.

`database/storage-audit-20261201.sql` is the read-only subset, for when you only
want the numbers.

**Inflow is capped in code** (`sync/sync_district.py`): the media ladder allows
~90 MB/35 days before it degrades image quality, ~140 MB before covers-only,
~180 MB before text-only rows, and each report keeps at most 4 gallery photos
(`Z7_MAX_GALLERY` overrides). Before 2026-12-01 those numbers were 420/620/780 MB
with no photo cap, which is how the bucket refilled from 924 MB to ~1.14 GB in a
month.

### Compressing the galleries (the real fix, once the 402 is gone)

Deleting is only a stopgap. `sync/recompress_storage.py` re-encodes photos in
place — same paths, so no URL or database change — and the second pass is where
the bytes are.

**Covers are protected by default.** The landing page's photo wall (`index.html`)
renders every project cover, so those stay at full quality; the project and club
page galleries get compressed.

```powershell
cd sync
python recompress_storage.py --dry-run --limit 40   # measure 40 images, upload nothing
python recompress_storage.py                        # galleries: 800px q0.62
```

Galleries are roughly 650 MB of the ~1.08 GB bucket, so expect about **half of
that back** (~320 MB) and a bucket just under 800 MB — under the 1 GB line, with
covers untouched. `--protect ""` adds covers (1024 q0.66), `--only cover` does
only those.

The first pass stored 1280/q0.75 and 960/q0.70, so re-running *those* numbers
gains nothing; the checkpoint records the settings and starts over when they
change.

It cannot run one second earlier: every read goes through the same gateway that
answers `402 Payment Required` (`Service for this project is restricted ...
exceed_storage_size_quota`). Nothing on this machine or in CI can read a single
byte of the bucket until that clears — which is why compression is not an
alternative to upgrading or freeing space, it is what you do immediately after.

**Still needs an account:** moving media off Supabase entirely (Cloudflare R2
free tier is 10 GB) — the same 402 blocks the download side.

## If something breaks

- **Live page shows stale data**: hard refresh; check Supabase Table Editor for rows.
- **Mosaic/carousel/gallery empty**: `zone7-data.js` fetch failing — check the
  project URL (`pdlolyghlgztjrpxwytl.supabase.co`) and anon key in the file.
- **Image upload fails**: Storage policy for `project-images` (INSERT/SELECT
  must be open to anon — check Storage → Policies).
- **Save fails with 409 duplicate**: project code race — admin auto-retries;
  if persistent, two clubs shared a code pattern; fix codes in Table Editor.
- **Sitemap missing**: `/sitemap.xml` rewrites to `/api/sitemap` (see vercel.json).

## Restore from backup

Backups are JSONL dumps (one JSON array per table per week, paginated).
To restore a table:

1. Open Supabase SQL Editor.
2. Generate INSERTs from the JSONL (small script or table-plus):
   `python3 -c "import json,sys; rows=json.load(open('backups/projects.jsonl')); print(';'.join(rows))"` then wrap in INSERT statements, or use Supabase "Import data from CSV/JSON" for a single table.
3. For full disaster recovery use Supabase's native PITR (Dashboard → Database → Backups) — it runs automatically and is the primary restore path; the JSONL dumps are the portable fallback.

## Known debt (accepted, tracked)

- Security hardening (RLS to anon=false, real auth, rate limits on /api) — deferred;
  credentials are hardcoded in `zone7-data.js` (see CLUB_CREDENTIALS / ZONAL_PASSWORD).
- SEO phase (dynamic meta, OG/Twitter cards, PWA) — planned next.
