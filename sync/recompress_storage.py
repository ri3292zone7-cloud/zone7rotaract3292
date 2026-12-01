"""One-off: recompress existing project media in place (shrinks storage).

Run AFTER the 402 storage restriction lifts. Reads every project's cover +
gallery URLs from REST, downloads each image, re-encodes smaller (cover
1280/q0.75, gallery 960/q0.70) and upserts to the SAME path — so URLs and
DB rows stay valid. Skips images that would not get >=15% smaller, and is
resumable via recompress-map.json.

Usage:
    python recompress_storage.py            # do it
    python recompress_storage.py --dry-run  # report only, no uploads
"""
import json
import sys
import time
import urllib.request

from images_pipeline import shrink_jpeg

SUPABASE_URL = 'https://pdlolyghlgztjrpxwytl.supabase.co'
SUPABASE_KEY = 'sb_publishable_MNRC6w2H8lZ9OANmmntZaQ__OBFwqCj'
BUCKET = 'project-images'
MAP = 'recompress-map.json'
MIN_SKIP = 60 * 1024          # don't bother below 60 KB
MIN_GAIN = 0.85               # keep only if new <= 85% of old
DELAY_S = 0.4
URL_PFX = f'{SUPABASE_URL}/storage/v1/object/public/{BUCKET}/'


def rest_projects():
    rows, offset, limit = [], 0, 1000
    while True:
        url = (f'{SUPABASE_URL}/rest/v1/projects'
               f'?select=id,cover,gallery&limit={limit}&offset={offset}')
        req = urllib.request.Request(url, headers={'apikey': SUPABASE_KEY})
        with urllib.request.urlopen(req, timeout=60) as r:
            batch = json.load(r)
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
                 'x-upsert': 'true'})
    with urllib.request.urlopen(req, timeout=60) as r:
        r.read()


def main():
    dry = '--dry-run' in sys.argv
    try:
        done = json.load(open(MAP, encoding='utf-8'))
    except FileNotFoundError:
        done = {}
    projects = rest_projects()
    print(f'projects={len(projects)} already_done={len(done)}', flush=True)
    saved = 0
    for p in projects:
        targets = []
        if isinstance(p.get('cover'), str) and p['cover'].startswith(URL_PFX):
            targets.append(('cover', p['cover'][len(URL_PFX):]))
        for u in (p.get('gallery') or []):
            if isinstance(u, str) and u.startswith(URL_PFX):
                targets.append(('gallery', u[len(URL_PFX):]))
        for kind, path in targets:
            key = f'{kind}:{path}'
            if key in done:
                continue
            try:
                old = fetch(URL_PFX + path)
                if len(old) < MIN_SKIP:
                    done[key] = 'skip-small'
                else:
                    if kind == 'cover':
                        new = shrink_jpeg(old, max_width=1280, quality=0.75)
                    else:
                        new = shrink_jpeg(old, max_width=960, quality=0.70)
                    if len(new) > MIN_GAIN * len(old):
                        done[key] = 'no-gain'
                    else:
                        if not dry:
                            upload(path, new)
                        saved += len(old) - len(new)
                        done[key] = f'{len(old)}->{len(new)}'
                        print(f'{path}: {len(old) // 1024}KB -> '
                              f'{len(new) // 1024}KB', flush=True)
            except Exception as e:  # noqa: BLE001 — record, keep going
                print(f'{path}: FAIL {type(e).__name__} {str(e)[:100]}',
                      flush=True)
                done[key] = f'error:{type(e).__name__}'
            if not dry:
                with open(MAP, 'w', encoding='utf-8') as map_file:
                    json.dump(done, map_file, indent=1)
            time.sleep(DELAY_S)
    if not dry:
        with open(MAP, 'w', encoding='utf-8') as map_file:
            json.dump(done, map_file, indent=1)
    print(f'DONE saved={saved // 1024}KB dry={dry}')


if __name__ == '__main__':
    sys.exit(main())
