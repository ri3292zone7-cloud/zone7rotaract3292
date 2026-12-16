"""Recompress existing project media in place (this is what shrinks the bucket).

Reads every project's cover + gallery URLs from REST, downloads each image,
re-encodes it smaller at the SAME path, and upserts it back — so URLs and DB
rows stay valid and nothing on the site has to change.

The second pass is where the bytes are. The first pass (Nov 2026) stored
covers at <=1280px q0.75 and gallery at <=960px q0.70, so re-running with the
same numbers gains nothing; the defaults here are tuned for a *second* pass
(1024 q0.66 / 800 q0.62), which is roughly half the bytes at a size that still
looks right in the site's lightbox.

The checkpoint records the target settings. Change them and the pass starts
over instead of silently skipping every file (the old flat checkpoint did not,
which is why a second run with new numbers would have done nothing).

Requires the storage API to answer: while the project is over its Free-plan
quota every read returns 402 and this exits with that explanation.

Covers are protected by default: the landing page's photo wall (index.html)
renders every project cover, so those stay untouched. Everything else - the
project and club page galleries - is compressed. Pass --protect "" to include
covers, or --only gallery (same effect, clearer).

Usage:
    python recompress_storage.py --dry-run --limit 40   # measure 40 images
    python recompress_storage.py                        # galleries only
    python recompress_storage.py --protect ""           # covers too
"""
import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.request

from images_pipeline import shrink_jpeg

SUPABASE_URL = 'https://pdlolyghlgztjrpxwytl.supabase.co'
SUPABASE_KEY = 'sb_publishable_MNRC6w2H8lZ9OANmmntZaQ__OBFwqCj'
BUCKET = 'project-images'
URL_PFX = f'{SUPABASE_URL}/storage/v1/object/public/{BUCKET}/'
MAP = 'recompress-map.json'

DEFAULTS = {
    'cover_width': 1024,
    'cover_quality': 0.66,
    'gallery_width': 800,
    'gallery_quality': 0.62,
    'min_gain': 0.85,        # keep only if the new file is <=85% of the old
    'min_bytes': 60 * 1024,  # not worth re-encoding below this
    'delay': 0.4,
}


class Restricted(RuntimeError):
    """The project's data plane answers 402 (over quota)."""


class UploadDenied(RuntimeError):
    """Storage RLS refuses UPDATE (the bucket policy is read/insert only)."""


def parse_args(argv=None):
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument('--dry-run', action='store_true',
                   help='download and measure, upload nothing, write no checkpoint')
    p.add_argument('--limit', type=int, default=0,
                   help='stop after N images (sample mode)')
    p.add_argument('--only', choices=['cover', 'gallery'],
                   help='process just one folder')
    p.add_argument('--cover-width', type=int, default=DEFAULTS['cover_width'])
    p.add_argument('--cover-quality', type=float, default=DEFAULTS['cover_quality'])
    p.add_argument('--gallery-width', type=int, default=DEFAULTS['gallery_width'])
    p.add_argument('--gallery-quality', type=float, default=DEFAULTS['gallery_quality'])
    p.add_argument('--min-gain', type=float, default=DEFAULTS['min_gain'],
                   help='skip unless the new file is this fraction of the old')
    p.add_argument('--min-bytes', type=int, default=DEFAULTS['min_bytes'],
                   help='skip images smaller than this many bytes')
    p.add_argument('--delay', type=float, default=DEFAULTS['delay'])
    p.add_argument('--protect', default='covers',
                   help='comma-separated folder prefixes to leave alone '
                        '(default: covers - the landing page photo wall)')
    p.add_argument('--map', default=MAP)
    return p.parse_args(argv)


def settings_of(args):
    return {
        'cover_width': args.cover_width,
        'cover_quality': args.cover_quality,
        'gallery_width': args.gallery_width,
        'gallery_quality': args.gallery_quality,
        'min_gain': args.min_gain,
    }


def rest_projects():
    rows, offset, limit = [], 0, 1000
    while True:
        url = (f'{SUPABASE_URL}/rest/v1/projects'
               f'?select=id,cover,gallery&limit={limit}&offset={offset}')
        req = urllib.request.Request(
            url, headers={'apikey': SUPABASE_KEY,
                          'Authorization': 'Bearer ' + SUPABASE_KEY})
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                batch = json.load(r)
        except urllib.error.HTTPError as e:
            if e.code == 402:
                raise Restricted(
                    'storage is restricted (402 Payment Required): the project is '
                    'over the Free-plan quota, so no image can be read or written. '
                    'Either free space (database/storage-slim-20261201.sql) or '
                    'upgrade for one month, then run this again.') from None
            raise
        rows.extend(batch)
        if len(batch) < limit:
            return rows
        offset += limit


def fetch(url):
    req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'})
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read()


def upload(path, jpeg_bytes):
    req = urllib.request.Request(
        f'{SUPABASE_URL}/storage/v1/object/{BUCKET}/{path}',
        data=jpeg_bytes, method='POST',
        headers={'apikey': SUPABASE_KEY,
                 'Authorization': 'Bearer ' + SUPABASE_KEY,
                 'Content-Type': 'image/jpeg',
                 'x-upsert': 'true',
                 # one year of browser caching: repeat views skip Supabase entirely
                 'cache-control': 'max-age=31536000'})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            r.read()
    except urllib.error.HTTPError as e:
        body = e.read().decode('utf-8', 'replace')
        if e.code in (400, 403) and (
                'row-level security' in body.lower()
                or 'access denied' in body.lower()):
            raise UploadDenied(
                'storage RLS denies UPDATE on the bucket; run '
                'database/storage-policies-20261209.sql once') from None
        raise


def targets(projects, only=None):
    """(kind, path) pairs, de-duplicated: one photo can appear twice."""
    seen, out = set(), []
    for p in projects:
        pairs = [('cover', p.get('cover'))] if isinstance(p.get('cover'), str) else []
        pairs += [('gallery', u) for u in (p.get('gallery') or [])
                  if isinstance(u, str)]
        for kind, url in pairs:
            if not url.startswith(URL_PFX):
                continue
            if only and kind != only:
                continue
            path = url[len(URL_PFX):]
            if path in seen:
                continue
            seen.add(path)
            out.append((kind, path))
    return out


def load_map(path, settings):
    try:
        with open(path, encoding='utf-8') as fh:
            raw = json.load(fh)
    except (FileNotFoundError, json.JSONDecodeError):
        return {}
    if isinstance(raw, dict) and 'items' in raw and 'settings' in raw:
        if raw['settings'] != settings:
            print('checkpoint was made with other settings - starting a fresh pass',
                  flush=True)
            return {}
        return raw['items']
    print('old-format checkpoint ignored - starting a fresh pass', flush=True)
    return {}


def save_map(path, settings, items):
    tmp = path + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as fh:
        json.dump({'settings': settings, 'items': items}, fh, indent=1)
    os.replace(tmp, path)


def is_protected(path, prefixes):
    """True when the path sits under one of the protected folders."""
    return any(path.startswith(p) for p in prefixes if p)


def main(argv=None):
    args = parse_args(argv)
    settings = settings_of(args)
    items = load_map(args.map, settings)

    try:
        projects = rest_projects()
    except Restricted as e:
        print(f'CANNOT RUN: {e}', file=sys.stderr)
        return 3

    protect = tuple(p.strip() for p in args.protect.split(',') if p.strip())
    pairs = targets(projects, only=args.only)
    todo = [(k, p) for k, p in pairs if not is_protected(p, protect)]
    print(f'projects={len(projects)} images={len(todo)} '
          f'protected={len(pairs) - len(todo)} '
          f'already_done={len(items)} dry={args.dry_run}', flush=True)

    old_total = new_total = done_n = skipped_n = failed_n = 0
    for kind, path in todo:
        if args.limit and done_n >= args.limit:
            break
        if path in items:
            continue
        try:
            old = fetch(URL_PFX + path)
            if len(old) < args.min_bytes:
                items[path] = 'skip-small'
                skipped_n += 1
                continue
            width, quality = ((args.cover_width, args.cover_quality) if kind == 'cover'
                              else (args.gallery_width, args.gallery_quality))
            new = shrink_jpeg(old, max_width=width, quality=quality)
            if len(new) > args.min_gain * len(old):
                items[path] = 'no-gain'
                skipped_n += 1
            else:
                if not args.dry_run:
                    upload(path, new)
                    items[path] = f'{len(old)}->{len(new)}'
                old_total += len(old)
                new_total += len(new)
                done_n += 1
                print(f'{path}: {len(old) // 1024}KB -> {len(new) // 1024}KB '
                      f'({len(new) * 100 // max(len(old), 1)}%)', flush=True)
        except UploadDenied as e:
            print(f'CANNOT RUN: {e}', file=sys.stderr)
            return 4
        except Exception as e:  # noqa: BLE001 - record it, keep going
            failed_n += 1
            # Do NOT checkpoint failures: a transient error should retry next run.
            print(f'{path}: FAIL {type(e).__name__} {str(e)[:100]}', flush=True)
        if not args.dry_run:
            save_map(args.map, settings, items)
        time.sleep(args.delay)

    if not args.dry_run:
        save_map(args.map, settings, items)

    saved = old_total - new_total
    pct = (saved * 100 // old_total) if old_total else 0
    print(f'DONE recompressed={done_n} skipped={skipped_n} failed={failed_n} '
          f'before={old_total // 1024 // 1024}MB after={new_total // 1024 // 1024}MB '
          f'saved={saved // 1024 // 1024}MB ({pct}%) dry={args.dry_run}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
