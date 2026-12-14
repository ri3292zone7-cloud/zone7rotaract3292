# -*- coding: utf-8 -*-
"""Move project gallery images out of Supabase Storage and into the repo.

The repo is deployed by Vercel, and `vercel.json` already serves
`/media/**` with a seven-day cache header, so a file committed here is a
file the site can serve. That is what lets the bucket be emptied without
changing the hosting stack.

Design notes
------------
* Content-addressed filenames (`media/projects/<sha16>.<ext>`) make the
  import idempotent, deduplicate byte-identical uploads, and give every
  URL immutable cache behaviour.
* The map written to `sync/media-map.json` is the rollback record. It maps
  the original storage path to the new repo path, in both directions.
* Nothing is deleted from Supabase here. `--delete` refuses to run unless
  every object it would remove has been verified present in the repo.

Usage
-----
    python import_media_to_repo.py --report
    python import_media_to_repo.py --download
    python import_media_to_repo.py --verify --online
    python import_media_to_repo.py --apply
    python import_media_to_repo.py --delete
"""
import argparse
import hashlib
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

SUPABASE_URL = "https://pdlolyghlgztjrpxwytl.supabase.co"
SUPABASE_KEY = "sb_publishable_MNRC6w2H8lZ9OANmmntZaQ__OBFwqCj"
BUCKET = "project-images"
STORAGE_PFX = f"{SUPABASE_URL}/storage/v1/object/public/{BUCKET}/"

# Repo root is the parent of sync/.
HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
MEDIA_DIR = os.path.join(REPO, "media", "projects")
MAP_PATH = os.path.join(HERE, "media-map.json")
SITE = "https://zone7rotaract3292.vercel.app"

HEADERS = {
    "apikey": SUPABASE_KEY,
    "Authorization": f"Bearer {SUPABASE_KEY}",
}

SCOPES = {
    "gallery": "gallery/",
    "covers": "covers/",
}


def log(msg):
    print(msg, flush=True)


def storage_path(url):
    """Return the bucket-relative path for a public storage URL, or None."""
    if not isinstance(url, str) or not url.startswith(STORAGE_PFX):
        return None
    path = url[len(STORAGE_PFX):]
    return urllib.parse.unquote(path.split("?")[0])


def public_url(path):
    return STORAGE_PFX + urllib.parse.quote(path)


def ext_for(path):
    base = path.rsplit("/", 1)[-1]
    if "." in base:
        ext = base.rsplit(".", 1)[-1].lower()
        if ext in ("jpg", "jpeg", "png", "webp", "gif"):
            return ".jpg" if ext == "jpeg" else "." + ext
    return ".jpg"


def fetch_json(url, headers=None):
    req = urllib.request.Request(url, headers=headers or HEADERS)
    with urllib.request.urlopen(req, timeout=120) as r:
        return json.loads(r.read().decode("utf-8"))


def fetch_bytes(url):
    req = urllib.request.Request(url, headers={"User-Agent": "zone7-media-import"})
    with urllib.request.urlopen(req, timeout=180) as r:
        return r.read()


def rest_rows(table, select, page=1000):
    rows, offset = [], 0
    while True:
        url = (f"{SUPABASE_URL}/rest/v1/{table}?select={select}"
               f"&limit={page}&offset={offset}")
        chunk = fetch_json(url)
        rows.extend(chunk)
        if len(chunk) < page:
            return rows
        offset += page


# --------------------------------------------------------------- collection

def collect(scope="gallery"):
    """Return [(project_id, position, storage_path)] for the chosen scope."""
    prefix = SCOPES[scope]
    out = []
    for row in rest_rows("projects", "id,club_slug,gallery,cover"):
        gallery = row.get("gallery") or []
        if not isinstance(gallery, list):
            continue
        for pos, url in enumerate(gallery):
            path = storage_path(url)
            if path and path.startswith(prefix):
                out.append((row["id"], pos, path))
    return out


def unique_paths(items):
    seen, ordered = set(), []
    for _, _, path in items:
        if path not in seen:
            seen.add(path)
            ordered.append(path)
    return ordered


# ---------------------------------------------------------------- operations

def load_map():
    if not os.path.exists(MAP_PATH):
        return {}
    with open(MAP_PATH, encoding="utf-8") as fh:
        return json.load(fh)


def save_map(mapping):
    tmp = MAP_PATH + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(mapping, fh, indent=1, sort_keys=True)
    os.replace(tmp, MAP_PATH)


def report(scope):
    items = collect(scope)
    paths = unique_paths(items)
    projects = {pid for pid, _, _ in items}
    log(f"scope={scope}")
    log(f"  project rows with images : {len(projects)}")
    log(f"  gallery entries          : {len(items)}")
    log(f"  unique storage objects   : {len(paths)}")
    return paths


def download(scope, delay=0.05, limit=0, workers=8):
    items = collect(scope)
    paths = unique_paths(items)
    if limit:
        paths = paths[:limit]
    os.makedirs(MEDIA_DIR, exist_ok=True)
    mapping = load_map()

    todo = [p for p in paths
            if not (p in mapping and os.path.exists(
                os.path.join(REPO, mapping[p].lstrip("/"))))]
    reused = len(paths) - len(todo)
    log(f"  {len(paths)} objects, {reused} already imported, {len(todo)} to fetch")

    added = failed = 0
    bytes_in = 0
    done = 0

    def fetch_one(path):
        try:
            return path, fetch_bytes(public_url(path)), None
        except urllib.error.HTTPError as exc:
            return path, None, f"HTTP {exc.code}"
        except Exception as exc:                                   # noqa: BLE001
            return path, None, str(exc)

    chunk = max(workers * 8, 32)
    with ThreadPoolExecutor(max_workers=workers) as pool:
        for start in range(0, len(todo), chunk):
            batch = todo[start:start + chunk]
            for path, blob, why in pool.map(fetch_one, batch):
                done += 1
                if blob is None:
                    failed += 1
                    if failed <= 10:
                        log(f"  FAIL {why} {path}")
                    continue
                digest = hashlib.sha256(blob).hexdigest()[:16]
                name = digest + ext_for(path)
                target = os.path.join(MEDIA_DIR, name)
                if not os.path.exists(target):
                    with open(target, "wb") as fh:
                        fh.write(blob)
                    added += 1
                    bytes_in += len(blob)
                else:
                    reused += 1
                mapping[path] = f"/media/projects/{name}"
                if delay:
                    time.sleep(delay)
            save_map(mapping)
            log(f"  {done}/{len(todo)}  new={added} reused={reused} "
                f"failed={failed}  {bytes_in / 1048576:.1f} MB")

    save_map(mapping)
    log(f"DONE added={added} existing={reused} failed={failed} "
        f"written={bytes_in / 1048576:.1f} MB unique_objects={len(mapping)}")
    return mapping


def verify(scope, online=False):
    mapping = load_map()
    paths = unique_paths(collect(scope))
    missing, online_bad = [], []
    for path in paths:
        rel = mapping.get(path)
        if not rel:
            missing.append((path, "unmapped"))
            continue
        disk = os.path.join(REPO, rel.lstrip("/"))
        if not os.path.exists(disk):
            missing.append((path, "no file"))
            continue
        if online:
            try:
                req = urllib.request.Request(
                    SITE + rel, headers={"User-Agent": "zone7-verify"})
                with urllib.request.urlopen(req, timeout=60) as r:
                    if r.status != 200:
                        online_bad.append((path, r.status))
                    elif hashlib.sha256(r.read()).hexdigest()[:16] not in os.path.basename(rel):
                        online_bad.append((path, "hash mismatch"))
            except Exception as exc:                                # noqa: BLE001
                online_bad.append((path, str(exc)))
    log(f"verify scope={scope} objects={len(paths)} "
        f"local_missing={len(missing)} online_bad={len(online_bad)}")
    for path, why in missing[:10]:
        log(f"  local {why}: {path}")
    for path, why in online_bad[:10]:
        log(f"  online {why}: {path}")
    return not missing and not online_bad


def apply_map(scope, delay=0.15):
    """Rewrite projects.gallery so every migrated entry uses the repo URL."""
    mapping = load_map()
    rows = rest_rows("projects", "id,gallery")
    changed = skipped = 0
    for row in rows:
        gallery = row.get("gallery") or []
        if not isinstance(gallery, list) or not gallery:
            continue
        new, dirty = [], False
        for url in gallery:
            path = storage_path(url)
            if path and path in mapping:
                new.append(mapping[path])
                dirty = True
            else:
                new.append(url)
        if not dirty:
            skipped += 1
            continue
        body = json.dumps({"gallery": new}).encode("utf-8")
        req = urllib.request.Request(
            f"{SUPABASE_URL}/rest/v1/projects?id=eq.{urllib.parse.quote(row['id'])}",
            data=body, method="PATCH",
            headers={**HEADERS, "Content-Type": "application/json",
                     "Prefer": "return=minimal"})
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                if r.status in (200, 204):
                    changed += 1
                else:
                    log(f"  PATCH {r.status} {row['id']}")
        except Exception as exc:                                    # noqa: BLE001
            log(f"  PATCH FAIL {row['id']}: {exc}")
        time.sleep(delay)
    log(f"apply scope={scope} rows_changed={changed} rows_unchanged={skipped}")


def delete(scope, delay=0.08):
    """Remove migrated objects from the bucket. Refuses unless verified."""
    if not verify(scope, online=False):
        log("ABORT: local verification failed; nothing deleted.")
        return
    mapping = load_map()
    paths = [p for p in unique_paths(collect(scope)) if p in mapping]
    removed = failed = 0
    for path in paths:
        req = urllib.request.Request(
            f"{SUPABASE_URL}/storage/v1/object/{BUCKET}/{urllib.parse.quote(path)}",
            method="DELETE", headers=HEADERS)
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                if r.status in (200, 204):
                    removed += 1
        except Exception as exc:                                    # noqa: BLE001
            failed += 1
            if failed <= 5:
                log(f"  DELETE FAIL {path}: {exc}")
        time.sleep(delay)
    log(f"delete scope={scope} removed={removed} failed={failed}")


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("--scope", choices=sorted(SCOPES), default="gallery")
    p.add_argument("--report", action="store_true")
    p.add_argument("--download", action="store_true")
    p.add_argument("--verify", action="store_true")
    p.add_argument("--online", action="store_true",
                   help="with --verify, also fetch each URL from the live site")
    p.add_argument("--apply", action="store_true")
    p.add_argument("--delete", action="store_true")
    p.add_argument("--limit", type=int, default=0)
    p.add_argument("--delay", type=float, default=0.0)
    p.add_argument("--workers", type=int, default=8)
    args = p.parse_args(argv)

    if args.report:
        report(args.scope)
    if args.download:
        download(args.scope, delay=args.delay, limit=args.limit,
                 workers=args.workers)
    if args.verify:
        ok = verify(args.scope, online=args.online)
        if not ok:
            sys.exit(1)
    if args.apply:
        apply_map(args.scope)
    if args.delete:
        delete(args.scope)


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    main()
