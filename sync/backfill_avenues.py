"""Rewrite every synced report's `category` to its district-portal Avenue.

Background: portal reports carry two fields — `Avenue` (one of the 9
canonical avenues: Membership Development, Club Administration, Service
Project, International Service, Professional Development, Finance, The
Rotary Foundation, Public Image, Young Leaders Contact) and a detailed
`Project Category` (Blood Donation, Dental Camp, ...). The sync stored
the detailed category in our `category` column, so the Club Admin
"Avenue" filter showed sub-types instead of avenues.

This one-off backfill replaces each row's category with the avenue the
portal itself reports for that report (list API, /project-reportsList):
  - district rows (`-d3292-<id>`): exact portal avenue by report id;
  - manual admin rows: majority avenue of their old detailed category
    (derived from the district pairs), else a keyword heuristic on
    title+category (same keywords the homepage uses), else Service
    Project. Every row is counted by source in the report.

Dry-run by default (prints the plan, writes nothing). Pass --apply to
PATCH the grouped updates. Runs on GitHub Actions (avenue-backfill.yml)
where the portal login secrets already live; locally it works too when
district_auth has a session/credentials.
"""
import argparse
import json
import re
import sys
import time
import urllib.parse
import urllib.request
from collections import Counter, defaultdict

import district_auth
import import_projects

CANONICAL = [
    'Membership Development', 'Club Administration', 'Service Project',
    'International Service', 'Professional Development', 'Finance',
    'The Rotary Foundation', 'Public Image', 'Young Leaders Contact',
]

# Same keyword sets as index.html's AVENUE_KW (manual-row fallback only).
AVENUE_KW = {
    'Membership Development': ['membership', 'member growth', 'retention'],
    'Club Administration': ['administration', 'installation', 'bod',
                            'assembly', 'drr visit', 'governance',
                            'transition', 'fellowship'],
    'International Service': ['international', 'twin', 'goodwill visit',
                              'exchange', 'mother language'],
    'Professional Development': ['professional', 'career', 'skill',
                                 'workshop', 'training', 'seminar',
                                 'counsel'],
    'Finance': ['finance', 'fundrais', 'budget', 'carnival'],
    'The Rotary Foundation': ['rotary foundation', 'trf', 'grant'],
    'Public Image': ['public image', 'publicity', 'social media',
                     'photowalk', 'public relation'],
    'Young Leaders Contact': ['interact', 'young leader', 'youth leader'],
}

DISTRICT_ID = re.compile(r'-d3292-(\d+)$')


def heuristic(title, category):
    text = f'{category or ""} {title or ""}'.lower()
    for avenue, keywords in AVENUE_KW.items():
        if any(k in text for k in keywords):
            return avenue
    return 'Service Project'


def portal_avenue_map(perpage=10, delay=1.0, max_pages=600):
    """{report_id_str: avenue} for every Zone VII report on the portal.

    The portal caps pages at 10 rows regardless of the requested perpage,
    so paging runs until an empty (or short) page rather than trusting
    the requested page size.
    """
    out = {}
    page = 1
    actual_size = None
    while page <= max_pages:
        d = district_auth.call_page(page, perpage=perpage)
        rows = d.get('data') or []
        if page == 1 and rows:
            print(f'portal list keys: {sorted(rows[0].keys())}', flush=True)
            for r in rows[:3]:
                print(f"  sample id={r.get('id')} avenue={r.get('avenue')!r}",
                      flush=True)
        if not rows:
            break
        if actual_size is None:
            actual_size = len(rows)
        for r in rows:
            avenue = (r.get('avenue') or '').strip()
            if r.get('id') is not None and avenue and avenue != 'N/A':
                out[str(r['id'])] = avenue
        print(f'portal page {page}: rows={len(rows)} mapped={len(out)}',
              flush=True)
        if len(rows) < actual_size:
            break
        page += 1
        time.sleep(delay)
    return out


def db_rows(page_size=1000):
    rows, offset = [], 0
    while True:
        batch = import_projects.rest(
            'GET',
            f'/rest/v1/projects?select=id,title,category'
            f'&limit={page_size}&offset={offset}')
        rows.extend(batch)
        if len(batch) < page_size:
            return rows
        offset += page_size


def build_cat_map(rows, portal):
    """old detailed category -> majority portal avenue (with vote counts)."""
    votes = defaultdict(Counter)
    for r in rows:
        m = DISTRICT_ID.search(r.get('id') or '')
        if m and m.group(1) in portal:
            votes[(r.get('category') or '').strip()][portal[m.group(1)]] += 1
    cat_map = {}
    for cat, counter in votes.items():
        if cat:
            cat_map[cat] = counter.most_common(1)[0][0]
    return cat_map, votes


def classify(row, portal, cat_map):
    """(avenue, source) for one DB row."""
    cat = (row.get('category') or '').strip()
    if cat in CANONICAL:
        return cat, 'already-canonical'
    m = DISTRICT_ID.search(row.get('id') or '')
    if m and m.group(1) in portal:
        return portal[m.group(1)], 'portal-exact'
    if cat in cat_map:
        return cat_map[cat], 'category-map'
    return heuristic(row.get('title'), cat), 'heuristic'


def build_plan(rows, portal):
    """{id: (avenue, source)} for rows whose category changes, + stats."""
    cat_map, votes = build_cat_map(rows, portal)
    plan, stats = {}, Counter()
    for r in rows:
        avenue, source = classify(r, portal, cat_map)
        stats[source] += 1
        cur = (r.get('category') or '').strip()
        if avenue != cur:
            plan[r['id']] = (avenue, source)
    multi = {c: dict(v) for c, v in votes.items() if len(v) > 1}
    return plan, cat_map, stats, multi


def patch_groups(plan, chunk=40):
    """[(avenue, [ids...]), ...] chunked for grouped PATCHes."""
    by = defaultdict(list)
    for pid, (avenue, _src) in plan.items():
        by[avenue].append(pid)
    groups = []
    for avenue, ids in sorted(by.items()):
        ids = sorted(ids)
        for i in range(0, len(ids), chunk):
            groups.append((avenue, ids[i:i + chunk]))
    return groups


def patch_group(avenue, ids):
    in_list = ','.join(f'"{i}"' for i in ids)
    path = ('/rest/v1/projects?id=in.(' +
            urllib.parse.quote(in_list, safe='(),.') + ')')
    req = urllib.request.Request(
        import_projects.SUPABASE_URL + path,
        data=json.dumps({'category': avenue,
                         'updated': int(time.time() * 1000)}).encode(),
        method='PATCH',
        headers={**import_projects.HEADERS, 'Prefer': 'return=minimal'})
    with urllib.request.urlopen(req, timeout=60) as r:
        r.read()


def category_counts(rows):
    return Counter((r.get('category') or '').strip() or '(empty)'
                   for r in rows)


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument('--apply', action='store_true',
                    help='write the PATCHes (default: dry-run plan only)')
    ap.add_argument('--perpage', type=int, default=10)
    args = ap.parse_args(argv)

    try:
        portal = portal_avenue_map(perpage=args.perpage)
    except RuntimeError as e:
        print(f'CANNOT RUN: {e}', file=sys.stderr)
        return 3
    print(f'portal avenues mapped: {len(portal)} reports', flush=True)

    rows = db_rows()
    print(f'db rows: {len(rows)}', flush=True)
    print('categories before:', dict(category_counts(rows).most_common()),
          flush=True)

    plan, cat_map, stats, multi = build_plan(rows, portal)
    print(f'classification: {dict(stats)}', flush=True)
    print(f'rows to change: {len(plan)}', flush=True)
    if multi:
        print('detailed categories mapping to >1 avenue (majority wins):',
              json.dumps(multi, indent=1), flush=True)
    by_avenue = Counter(av for av, _ in plan.values())
    print(f'changes by avenue: {dict(by_avenue.most_common())}', flush=True)
    unknown = sorted({av for av in by_avenue if av not in CANONICAL})
    if unknown:
        print(f'WARNING non-canonical avenues in plan: {unknown}',
              flush=True)

    if not args.apply:
        print('DRY RUN - nothing written. Re-run with --apply to PATCH.',
              flush=True)
        return 0

    groups = patch_groups(plan)
    print(f'applying {len(groups)} grouped PATCHes...', flush=True)
    done = 0
    for avenue, ids in groups:
        patch_group(avenue, ids)
        done += len(ids)
        print(f'  {avenue}: {len(ids)} rows (total {done}/{len(plan)})',
              flush=True)
        time.sleep(0.3)

    after = db_rows()
    print('categories after:', dict(category_counts(after).most_common()),
          flush=True)
    leftover = [r for r in after
                if (r.get('category') or '').strip() not in CANONICAL]
    print(f'DONE changed={len(plan)} leftover_noncanonical={len(leftover)}',
          flush=True)
    for r in leftover[:20]:
        print(f"  leftover {r['id']}: category={r.get('category')!r}",
              flush=True)
    return 0


if __name__ == '__main__':
    sys.exit(main())
