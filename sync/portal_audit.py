"""Read-only audit: district Zone VII reports vs Zone 7 Supabase.

Answers "what have the clubs uploaded so far?" without touching either side.
Runs in GitHub Actions (DISTRICT_EMAIL / DISTRICT_PASSWORD secrets) or
locally when a district session / credentials file exists.

Output: a markdown summary on stdout (+ job summary) and portal-audit.json.
"""
import json
import os
import re
import sys
import time
import urllib.request
from collections import Counter
from datetime import date

import district_auth
from zone7_filter import CLUB_TO_SLUG, QUARANTINE

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_JS = os.path.join(REPO_ROOT, 'zone7-data.js')
SUPABASE_URL = 'https://pdlolyghlgztjrpxwytl.supabase.co'
PERPAGE = 50
DELAY_S = 0.4
OUT = 'portal-audit.json'


def supabase_key():
    text = open(DATA_JS, encoding='utf-8').read()
    return re.search(r'SUPABASE_ANON_KEY = "([^"]+)"', text).group(1)


def supabase_ids(key):
    ids, offset = set(), 0
    while True:
        req = urllib.request.Request(
            f'{SUPABASE_URL}/rest/v1/projects?select=id&limit=1000&offset={offset}',
            headers={'apikey': key, 'Authorization': 'Bearer ' + key})
        with urllib.request.urlopen(req, timeout=60) as r:
            batch = json.load(r)
        ids.update(row['id'] for row in batch)
        if len(batch) < 1000:
            return ids
        offset += 1000


def ry_of(row):
    raw = str(row.get('start_date') or row.get('end_date') or '')
    m = re.match(r'(\d{4})-(\d{2})', raw)
    if not m:
        return '----'
    y, mth = int(m.group(1)), int(m.group(2))
    return f'{y}-{str(y + 1)[2:]}' if mth >= 7 else f'{y - 1}-{str(y)[2:]}'


def main():
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    rows, total = [], 0
    page = 1
    while page <= 400:
        try:
            d = district_auth.call_page(page, perpage=PERPAGE)
        except Exception as e:  # noqa: BLE001
            print(f'page {page}: CALL FAILED {e}', file=sys.stderr, flush=True)
            return 2
        batch = d.get('data', [])
        meta = d.get('meta') or {}
        total = meta.get('total') or total
        rows.extend(batch)
        print(f'page {page}: rows={len(batch)} total={len(rows)}/{total or "?"}',
              file=sys.stderr, flush=True)
        if not batch or (total and len(rows) >= total):
            break
        page += 1
        time.sleep(DELAY_S)
    pages = page

    key = supabase_key()
    have = supabase_ids(key)

    by_ry = Counter(ry_of(r) for r in rows)
    in_scope = [r for r in rows if (r.get('clubs') or '').strip() in CLUB_TO_SLUG]
    quarantine = [r for r in rows if (r.get('clubs') or '').strip() in QUARANTINE]
    current_ry = '2026-27'
    by_club_current = Counter(
        (r.get('clubs') or '').strip() for r in rows
        if ry_of(r) == current_ry and (r.get('clubs') or '').strip() in CLUB_TO_SLUG)
    have_suffix = {x.rsplit('-d3292-', 1)[-1] for x in have if '-d3292-' in x}
    missing = [r for r in in_scope if str(r['id']) not in have_suffix]

    newest = sorted(rows, key=lambda r: r.get('id', 0), reverse=True)[:15]
    report = {
        'generated': date.today().isoformat(),
        'district_total': total,
        'rows_fetched': len(rows),
        'pages': pages,
        'zone7_in_scope': len(in_scope),
        'zone7_missing_from_supabase': len(missing),
        'quarantined_baneshwor_old': len(quarantine),
        'by_rotary_year': dict(sorted(by_ry.items(), reverse=True)),
        'by_club_2026_27': dict(sorted(by_club_current.items(),
                                        key=lambda kv: (-kv[1], kv[0]))),
        'newest': [
            {'id': r.get('id'), 'date': r.get('start_date'),
             'club': r.get('clubs'), 'title': r.get('title'),
             'in_scope': (r.get('clubs') or '').strip() in CLUB_TO_SLUG,
             'synced': str(r.get('id')) in have_suffix}
            for r in newest
        ],
        'missing': [
            {'id': r.get('id'), 'date': r.get('start_date'),
             'club': r.get('clubs'), 'title': r.get('title')}
            for r in sorted(missing, key=lambda x: x.get('id', 0), reverse=True)
        ],
    }
    json.dump(report, open(OUT, 'w', encoding='utf-8'), indent=1, ensure_ascii=False)

    lines = [
        '## District portal audit — Zone VII',
        '',
        f'- District list total (all zones): **{total}**',
        f'- Zone VII reports fetched: **{len(rows)}**',
        f'- In-scope (9 Zone 7 clubs): **{len(in_scope)}**',
        f'- Missing from Supabase: **{len(missing)}**',
        f'- Quarantined RAC Baneshwor (OLD): {len(quarantine)}',
        '',
        '### Reports per Rotary Year',
        '',
        '| RY | Reports |',
        '|---|---|',
    ]
    for y in sorted(by_ry, reverse=True):
        lines.append(f'| {y} | {by_ry[y]} |')
    lines += ['', '### RY 2026-27 uploads per club', '',
              '| Club | Reports |', '|---|---|']
    for club, n in sorted(by_club_current.items(), key=lambda kv: (-kv[1], kv[0])):
        lines.append(f'| {club} | {n} |')
    lines += ['', '### Newest 15 district reports', '',
              '| id | date | club | title | synced |', '|---|---|---|---|---|']
    for r in newest:
        mark = 'yes' if str(r.get('id')) in have_suffix else ('out-of-scope' if (r.get('clubs') or '').strip() not in CLUB_TO_SLUG else '**NO**')
        lines.append(f"| {r.get('id')} | {r.get('start_date')} | {r.get('clubs')} | "
                     f"{(r.get('title') or '')[:60]} | {mark} |")
    if missing:
        lines += ['', '### Missing in-scope reports', '',
                  '| id | date | club | title |', '|---|---|---|---|']
        for r in report['missing'][:100]:
            lines.append(f"| {r['id']} | {r['date']} | {r['club']} | "
                         f"{(r['title'] or '')[:70]} |")
    text = '\n'.join(lines)
    print(text)
    summary = os.environ.get('GITHUB_STEP_SUMMARY')
    if summary:
        open(summary, 'a', encoding='utf-8').write(text + '\n')
    return 0


if __name__ == '__main__':
    sys.exit(main())
