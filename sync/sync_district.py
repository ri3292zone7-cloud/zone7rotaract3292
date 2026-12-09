"""Ongoing Zone 7 <-> district sync. New district reports -> Supabase projects.

State: district-sync-state.json {last_seen_id, last_run, total_synced,
media_log}. Polls reportsByZone (zone=7, sort desc by id) and processes only
ids newer than last_seen_id, then reuses the one-shot pipeline modules:
  zone7_filter -> fetch_details -> district_parse -> images_pipeline/
  import_images -> map_district_to_zone7 -> import_projects.

Limitations (documented, not hidden):
- New reports only. Edits to old reports don't resurface in the desc-by-id
  list, so they are NOT picked up. Fix manually via admin panel.
- District has no webhooks; run on a schedule (see SYNC-README.md).

Storage budget (added 2026-11-02 after the Free-plan 1 GB quota outage):
media_log is a rolling 35-day ledger of uploaded bytes; image quality
degrades by mode (full -> degraded -> cover-only -> none) as the day/month
budgets fill. A 402 from Supabase aborts the run WITHOUT advancing the
watermark, so affected reports retry on the next run.
"""
import argparse
import json
import os
import re
import sys
import time
from datetime import datetime, timedelta, timezone

import extract_zone7
import fetch_details
import import_images
import import_projects
from map_district_to_zone7 import to_project
from images_pipeline import storage_paths, shrink_jpeg
from zone7_filter import keep_row_any_ry

STATE = 'district-sync-state.json'

# --- storage budget ---------------------------------------------------------
# Free plan holds ~1 GB and the quota is enforced on the billing-month GB-Hr
# average, so monthly inflow must stay far below it. media_log tracks uploaded
# bytes as [{date, bytes}, ...]. Ladder (cover width, quality / gallery w, q):
# 2026-12-01: tightened after the second 1 GB outage. The previous ladder let
# 620 MB/month through, which alone could refill the bucket; these caps aim at
# ~60-90 MB/month of new media instead of ~200 MB.
DAILY_SOFT = 6 * 1024 * 1024     # -> degraded
DAILY_HARD = 10 * 1024 * 1024    # -> cover only
MONTH_SOFT = 90 * 1024 * 1024    # -> degraded   (rolling 35-day window)
MONTH_CAP = 140 * 1024 * 1024    # -> cover only
HARD_STOP = 180 * 1024 * 1024    # -> no images at all (site renders text card)
WINDOW_DAYS = 35
MODE_FULL = ((1280, 0.75), (960, 0.70))
MODE_DEGRADED = ((960, 0.62), (720, 0.55))

# A district report can carry a dozen photos; the site never shows more than a
# handful, so only the first N gallery images are rehosted. Override with
# Z7_MAX_GALLERY when a report really needs the full set.
MAX_GALLERY = int(os.environ.get('Z7_MAX_GALLERY', '4'))


def gallery_urls(urls, cap=MAX_GALLERY):
    """Gallery URLs to rehost: everything after the cover, capped at `cap`."""
    return list(urls[1:])[:max(int(cap), 0)]



def media_log_prune(state):
    today = datetime.now(timezone.utc).date()
    cut = (today - timedelta(days=WINDOW_DAYS)).isoformat()
    state['media_log'] = [e for e in state.get('media_log', [])
                          if isinstance(e, dict) and e.get('date', '') >= cut]


def budget_mode(state):
    """full | degraded | cover | none — recomputed before each report."""
    media_log_prune(state)
    log = state['media_log']
    today = datetime.now(timezone.utc).date().isoformat()
    day = sum(e['bytes'] for e in log if e['date'] == today)
    month = sum(e['bytes'] for e in log)
    if month >= HARD_STOP:
        return 'none'
    if month >= MONTH_CAP or day >= DAILY_HARD:
        return 'cover'
    if month >= MONTH_SOFT or day >= DAILY_SOFT:
        return 'degraded'
    return 'full'


def charge_bytes(state, n):
    today = datetime.now(timezone.utc).date().isoformat()
    for e in state['media_log']:
        if e['date'] == today:
            e['bytes'] += n
            break
    else:
        state['media_log'].append({'date': today, 'bytes': n})


def new_since_state(rows, last_seen_id):
    """Rows (desc by id) newer than the stored watermark."""
    return [r for r in rows if r.get('id', 0) > last_seen_id]


def load_state():
    try:
        return json.load(open(STATE, encoding='utf-8'))
    except FileNotFoundError:
        return {'last_seen_id': 0, 'last_run': None, 'total_synced': 0}


def save_state(state):
    json.dump(state, open(STATE, 'w', encoding='utf-8'), indent=1)


def parse_args(argv=None):
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument('--ids', default='',
                   help='comma-separated district report ids to (re)import '
                        'regardless of the watermark; watermark is left alone')
    return p.parse_args(argv)


def wanted_ids(spec):
    return {int(x) for x in re.split(r'[,\s]+', spec or '') if x.isdigit()}


def fetch_fresh(last_seen, ids):
    """Rows to process: the wanted ids (repair) or everything past the watermark."""
    fresh = []
    page = 1
    while page <= (60 if ids else 50):
        try:
            d = extract_zone7.call_page(page)
        except RuntimeError as e:
            # Auth failure (dead session, no/expired credentials) — say so
            # plainly for the scheduled-run logs instead of a bare traceback.
            print(f'SYNC ABORTED: {e}', flush=True)
            raise
        rows = d.get('data', [])
        if not rows:
            break
        if ids:
            fresh.extend(r for r in rows if r.get('id') in ids)
            if ids <= {r.get('id') for r in fresh}:
                break
        else:
            batch = new_since_state(rows, last_seen)
            fresh.extend(batch)
            if len(batch) < len(rows):
                break  # reached previously-seen ids
        page += 1
        if page > (60 if ids else 50):
            print(f"safety cap {60 if ids else 50} pages", flush=True)
            break
        time.sleep(extract_zone7.DELAY_S)
    return fresh


def next_watermark(last_seen, fresh_ids, failed_ids):
    """Highest district id safe to skip.

    A transient failure must never be stepped over: hold the watermark just
    below the LOWEST failed id so the next run retries it. Never move
    backwards past the existing watermark.
    """
    if failed_ids:
        return max(last_seen, min(failed_ids) - 1)
    return max(fresh_ids) if fresh_ids else last_seen


def project_exists(rid):
    """True when a projects row for this district report already exists."""
    rows = import_projects.rest(
        'GET', f'/rest/v1/projects?select=id&id=like.*-d3292-{rid}&limit=1')
    return bool(rows)


def main(argv=None):
    args = parse_args(argv)
    ids = wanted_ids(args.ids)
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    state = load_state()
    last_seen = state['last_seen_id']
    print(f'state: last_seen_id={last_seen}'
          + (f' repair ids={sorted(ids)}' if ids else ''), flush=True)
    try:
        fresh = fetch_fresh(last_seen, ids)
    except RuntimeError:
        return 2
    if ids:
        not_found = ids - {r.get('id') for r in fresh}
        if not_found:
            print(f'ids not found on the portal: {sorted(not_found)}', flush=True)
    print(f'new rows to process: {len(fresh)}', flush=True)
    if not fresh:
        state['last_run'] = datetime.now(timezone.utc).isoformat()
        save_state(state)
        print('nothing new', flush=True)
        return
    kept = []
    for r in fresh:
        ok, slug, reason = keep_row_any_ry(r)
        print(f"{r.get('id')}: {reason} ({r.get('clubs')})", flush=True)
        if ok:
            kept.append({**r, '_slug': slug})
    if not kept:
        if not ids:
            state['last_seen_id'] = max(r['id'] for r in fresh)
            print('new rows but none in scope; watermark advanced', flush=True)
        else:
            print('repair ids are not in scope; nothing imported', flush=True)
        state['last_run'] = datetime.now(timezone.utc).isoformat()
        save_state(state)
        return
    opener = fetch_details.make_opener()
    img_opener = import_images.district_opener()
    counters = {}
    synced = 0
    failed_ids = []
    for r in kept:
        rid = r['id']
        try:
            if not ids and project_exists(rid):
                print(f'{rid}: already in Supabase, skip', flush=True)
                continue
            html = fetch_details.fetch(opener, rid)
            if 'Report Profile' not in html:
                print(f'{rid}: not a report page, skipped', flush=True)
                continue
            from district_parse import parse_report_detail
            d = parse_report_detail(html, rid)
            d['_slug'] = r['_slug']
            d['_list'] = {k: r[k] for k in
                          ('title', 'clubs', 'avenue', 'project_type',
                           'start_date', 'end_date', 'current_rota_year_id')}
            urls = d.get('images') or []
            cover, gallery = '', []
            mode = budget_mode(state)
            uploaded = 0
            if urls and mode == 'none':
                print(f'{rid}: storage budget exhausted — text-only row',
                      flush=True)
            elif urls:
                g_urls = gallery_urls(urls)
                cp, gp = storage_paths(rid, 1 + len(g_urls))
                (cw, cq), (gw, gq) = (MODE_FULL if mode == 'full'
                                      else MODE_DEGRADED)
                cdata = shrink_jpeg(import_images.download(img_opener, urls[0]),
                                    max_width=cw, quality=cq)
                cover = import_images.upload(cp, cdata)
                uploaded += len(cdata)
                if mode != 'cover':
                    for pth, u in zip(gp, g_urls):
                        gdata = shrink_jpeg(
                            import_images.download(img_opener, u),
                            max_width=gw, quality=gq)
                        gallery.append(import_images.upload(pth, gdata))
                        uploaded += len(gdata)
                charge_bytes(state, uploaded)
                if mode != 'full':
                    print(f"{rid}: media mode={mode} (day/month budgets) "
                          f"cover + {len(gallery)} gallery", flush=True)
            p = to_project(d, strict_ry=False)
            p['cover'] = cover
            p['gallery'] = gallery
            if r['_slug'] not in counters:
                counters[r['_slug']] = import_projects.existing_codes(r['_slug'])
            p['project_code'] = import_projects.next_code(counters, r['_slug'])
            p['updated'] = int(time.time() * 1000)
            import_projects.upsert(p)
            synced += 1
            print(f"{rid}: synced {p['club_slug']} {p['project_code']}", flush=True)
        except ValueError as e:
            print(f'{rid}: quarantined ({e})', flush=True)
        except Exception as e:  # noqa: BLE001 — keep going
            if '402' in str(e) or 'restricted' in str(e).lower():
                print(f'{rid}: SYNC ABORTED — Supabase restricted (402). '
                      'Watermark NOT advanced; report retries next run.',
                      flush=True)
                state['last_run'] = datetime.now(timezone.utc).isoformat()
                save_state(state)
                return 2
            failed_ids.append(rid)
            print(f'{rid}: FAIL {type(e).__name__} {str(e)[:120]}', flush=True)
        time.sleep(1.5)
    state['last_run'] = datetime.now(timezone.utc).isoformat()
    state['total_synced'] = state.get('total_synced', 0) + synced
    if ids:
        print(f'repair mode: watermark unchanged ({last_seen})', flush=True)
    else:
        state['last_seen_id'] = next_watermark(
            last_seen, [r['id'] for r in fresh], failed_ids)
        if failed_ids:
            print(f'watermark held at {state["last_seen_id"]} — '
                  f'{len(failed_ids)} report(s) will retry', flush=True)
    save_state(state)
    print(f'DONE synced={synced} watermark={state["last_seen_id"]}', flush=True)


if __name__ == '__main__':
    sys.exit(main())
