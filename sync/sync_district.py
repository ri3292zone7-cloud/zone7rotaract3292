"""Ongoing Zone 7 <-> district sync. New district reports -> Supabase projects.

State: district-sync-state.json {last_seen_id, last_run, total_synced,
media_log}. Polls reportsByZone (zone=7, sort desc by id) and processes only
ids newer than last_seen_id, then reuses the one-shot pipeline modules:
  zone7_filter -> fetch_details -> district_parse -> images_pipeline/
  import_images -> map_district_to_zone7 -> import_projects.

Edits: each run also rechecks every in-scope report of the CURRENT Rota Year
(zone7_filter.RY) against fingerprints kept in the state file, so edited text
or media is re-imported without re-uploading unchanged images. Past-year
reports are not rechecked automatically; --ids still forces a specific report.

Storage budget (added 2026-11-02 after the Free-plan 1 GB quota outage):
media_log is a rolling 35-day ledger of uploaded bytes; image quality
degrades by mode (full -> degraded -> cover-only -> none) as the day/month
budgets fill. A 402 from Supabase aborts the run WITHOUT advancing the
watermark, so affected reports retry on the next run.
"""
import argparse
import hashlib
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
from zone7_filter import keep_row_any_ry, RY as CURRENT_RY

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

# --- edit recheck (CURRENT Rota Year only) ----------------------------------
# New reports arrive through the id watermark; edits keep their id and would
# otherwise never be seen again. Each run re-reads the detail page of every
# in-scope report of the current Rota Year and compares a fingerprint with the
# one stored in the state file, so unchanged reports cost no storage uploads.
RECHECK_MAX = int(os.environ.get('Z7_RECHECK_MAX', '400'))
RECHECK_STATE_CAP = 600
RECHECK_DELAY_S = 0.8
TEXT_FIELDS = ('title', 'category', 'date', 'location', 'summary', 'body',
               'attendees', 'volunteer_hours', 'duration', 'jointly_with',
               'host_status')


def text_hash(project):
    """Stable hash of a report's text fields (media and timestamps excluded)."""
    payload = {k: project.get(k) for k in TEXT_FIELDS}
    return hashlib.sha256(
        json.dumps(payload, sort_keys=True, default=str).encode()).hexdigest()[:16]


def fingerprint(project, urls):
    """What an edited report would change: text hash + source media urls."""
    urls = list(urls or [])
    return {'h': text_hash(project),
            'c': urls[0] if urls else '',
            'g': gallery_urls(urls)}


def text_changed(old, new):
    return (old or {}).get('h') != new.get('h')


def media_changed(old, new):
    old = old or {}
    return ((old.get('c') or '') != new.get('c')
            or list(old.get('g') or []) != list(new.get('g') or []))


def current_ry_only(rows, ry):
    return [r for r in rows if r.get('current_rota_year_id') == ry]


def prune_fingerprints(fps, keep, cap=RECHECK_STATE_CAP):
    """Drop fingerprints for reports no longer rechecked; cap the rest."""
    kept = {str(k): v for k, v in fps.items() if str(k) in keep}
    if len(kept) > cap:
        for k in sorted(kept, key=lambda x: int(x) if x.isdigit() else 0)[:-cap]:
            del kept[k]
    return kept


def portal_rows_current_ry(pages=20):
    """List rows for the current Rota Year (newest first; 2 empty pages stop)."""
    out, misses, page = [], 0, 1
    while page <= pages:
        d = extract_zone7.call_page(page)
        rows = d.get('data', []) or []
        if not rows:
            break
        ry = current_ry_only(rows, CURRENT_RY)
        out.extend(ry)
        misses = 0 if ry else misses + 1
        if misses >= 2:
            break
        page += 1
        time.sleep(extract_zone7.DELAY_S)
    return out


def existing_project(pid):
    rows = import_projects.rest(
        'GET', f'/rest/v1/projects?select=id,title,category,date,location,summary,'
               f'body,cover,gallery,attendees,volunteer_hours,duration,'
               f'jointly_with,host_status&id=eq.{pid}&limit=1')
    return rows[0] if rows else None


def recheck_current_ry(state, opener, img_opener):
    """Refresh current-Rota-Year reports edited on the district portal.

    Only what actually changed is written: text columns always, media only when
    the source urls changed (and the storage budget allows). Board/about fields
    are never touched. Returns (checked, updated, failed).
    """
    fps = dict(state.get('fingerprints') or {})
    try:
        rows = portal_rows_current_ry()
    except RuntimeError as e:
        print(f'recheck aborted: {e}', flush=True)
        return 0, 0, 0
    if not rows:
        print('recheck: no current-RY rows returned, fingerprints kept', flush=True)
        return 0, 0, 0
    seen = {str(r.get('id')) for r in rows}
    checked = updated = failed = 0
    print(f'recheck: {len(rows)} current-RY row(s) on the portal', flush=True)
    for r in rows[:RECHECK_MAX]:
        rid = r.get('id')
        ok, slug, reason = keep_row_any_ry(r)
        if not ok:
            continue
        try:
            html = fetch_details.fetch(opener, rid)
            if 'Report Profile' not in html:
                print(f'{rid}: recheck: not a report page', flush=True)
                failed += 1
                continue
            from district_parse import parse_report_detail
            d = parse_report_detail(html, rid)
            d['_slug'] = slug
            d['_list'] = {k: r.get(k) for k in
                          ('title', 'clubs', 'avenue', 'project_type',
                           'start_date', 'end_date', 'current_rota_year_id')}
            p = to_project(d, strict_ry=False)
            urls = d.get('images') or []
            new_fp = fingerprint(p, urls)
            old_fp = fps.get(str(rid))
            existing = existing_project(p['id'])
            if existing is None:
                continue  # not on our site yet; the new-id pass owns it
            checked += 1
            if old_fp is None:
                if not text_changed(fingerprint(existing, []), new_fp):
                    fps[str(rid)] = new_fp
                    print(f'{rid}: recheck: unchanged (seeded)', flush=True)
                    continue
                old_fp = {'h': None, 'c': None, 'g': None}  # full refresh
            want_text = text_changed(old_fp, new_fp)
            want_media = media_changed(old_fp, new_fp)
            if not want_text and not want_media:
                fps[str(rid)] = new_fp
                continue
            cover = existing.get('cover') or ''
            gallery = list(existing.get('gallery') or [])
            mode = budget_mode(state)
            if want_media and mode == 'none':
                print(f'{rid}: recheck: media changed but storage budget '
                      f'exhausted - text only', flush=True)
                want_media = False
            if want_media:
                (cw, cq), (gw, gq) = (MODE_FULL if mode == 'full'
                                      else MODE_DEGRADED)
                cp, gp = storage_paths(rid, 1 + len(gallery_urls(urls)))
                uploaded = 0
                if urls and old_fp.get('c') != new_fp['c']:
                    cdata = shrink_jpeg(
                        import_images.download(img_opener, urls[0]),
                        max_width=cw, quality=cq)
                    cover = import_images.upload(cp, cdata)
                    uploaded += len(cdata)
                if mode != 'cover' and list(old_fp.get('g') or []) != new_fp['g']:
                    gallery = []
                    for pth, u in zip(gp, gallery_urls(urls)):
                        gdata = shrink_jpeg(
                            import_images.download(img_opener, u),
                            max_width=gw, quality=gq)
                        gallery.append(import_images.upload(pth, gdata))
                        uploaded += len(gdata)
                charge_bytes(state, uploaded)
            p['cover'] = cover
            p['gallery'] = gallery
            p['updated'] = int(time.time() * 1000)
            import_projects.upsert(p)
            fps[str(rid)] = new_fp
            updated += 1
            kinds = '+'.join(x for x in (('text' if want_text else ''),
                                        ('media' if want_media else '')) if x)
            print(f'{rid}: recheck: updated {kinds or "metadata"} ({slug})',
                  flush=True)
        except Exception as e:  # noqa: BLE001 - one bad report never stops the run
            failed += 1
            print(f'{rid}: recheck FAIL {type(e).__name__} {str(e)[:120]}',
                  flush=True)
        time.sleep(RECHECK_DELAY_S)
    state['fingerprints'] = prune_fingerprints(fps, seen)
    print(f'recheck (RY {CURRENT_RY}): checked={checked} updated={updated} '
          f'failed={failed}', flush=True)
    return checked, updated, failed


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
    p.add_argument('--no-recheck', action='store_true',
                   help='skip the current-Rota-Year edit recheck')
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
        if not ids and not args.no_recheck:
            try:
                recheck_current_ry(state, fetch_details.make_opener(),
                                   import_images.district_opener())
            except Exception as e:  # noqa: BLE001 - never fail the run for this
                print(f'recheck skipped: {type(e).__name__} {e}', flush=True)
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
            p['updated'] = int(time.time() * 1000)
            import_projects.upsert(p)
            synced += 1
            print(f"{rid}: synced {p['club_slug']}", flush=True)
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
    if not ids and not args.no_recheck:
        try:
            recheck_current_ry(state, opener, img_opener)
        except Exception as e:  # noqa: BLE001 - never fail the run for this
            print(f'recheck skipped: {type(e).__name__} {e}', flush=True)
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
