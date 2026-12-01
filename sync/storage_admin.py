"""Run the storage SQL through the Supabase Management API.

Why: while the project is over its Free-plan storage quota the data plane
(REST + Storage) answers 402, but the management plane still works. That makes
this the only way to audit and trim the bucket from CI or a laptop until the
restriction lifts.

Usage
    python storage_admin.py --mode audit
    python storage_admin.py --mode simulate --target-mb 750
    python storage_admin.py --mode apply    --target-mb 750 --protect-year 2024

Env
    SUPABASE_ACCESS_TOKEN  personal access token (account -> Access Tokens)
    SUPABASE_PROJECT_REF   defaults to pdlolyghlgztjrpxwytl

The SQL files are single-grid on purpose: the endpoint, like the SQL Editor,
returns only the last statement's result.
"""
import json
import os
import re
import sys
import urllib.error
import urllib.request

API = 'https://api.supabase.com/v1/projects/{ref}/database/query'
DEFAULT_REF = 'pdlolyghlgztjrpxwytl'
HERE = os.path.dirname(os.path.abspath(__file__))
DB_DIR = os.path.join(os.path.dirname(HERE), 'database')
FILES = {
    'audit': os.path.join(DB_DIR, 'storage-audit-20261201.sql'),
    'simulate': os.path.join(DB_DIR, 'storage-slim-20261201.sql'),
    'apply': os.path.join(DB_DIR, 'storage-slim-20261201.sql'),
}

CONFIG_RE = re.compile(
    r'select \(\d+::bigint \* 1024 \* 1024\) as target_bytes,.*?as protect_year;',
    re.S)


def configure(sql, do_delete, target_mb, protect_year):
    """Rewrite the two CONFIG knobs in the slim script."""
    replacement = (
        'select ({target}::bigint * 1024 * 1024) as target_bytes,\n'
        '{flag} as do_delete,\n'
        '{year} as protect_year;'
    ).format(target=int(target_mb),
             flag='true ' if do_delete else 'false',
             year=int(protect_year))
    new, n = CONFIG_RE.subn(replacement, sql)
    if not n:
        raise ValueError('config block not found - is that the slim script?')
    return new


def _cell(value):
    if value is None:
        return '-'
    if isinstance(value, (dict, list)):
        return json.dumps(value, ensure_ascii=False)
    return str(value)


def render(rows):
    """Markdown table for the GitHub job summary / terminal."""
    if not rows:
        return '_no rows returned_'
    if not isinstance(rows, list) or not isinstance(rows[0], dict):
        return '```json\n' + json.dumps(rows, indent=1, ensure_ascii=False) + '\n```'
    cols = list(rows[0].keys())
    out = ['| ' + ' | '.join(cols) + ' |',
           '|' + '|'.join('---' for _ in cols) + '|']
    for row in rows:
        out.append('| ' + ' | '.join(_cell(row.get(c)) for c in cols) + ' |')
    return '\n'.join(out)


def run_query(sql, token, project_ref=DEFAULT_REF, read_only=False, timeout=300):
    body = json.dumps({'query': sql, 'read_only': bool(read_only)}).encode('utf-8')
    req = urllib.request.Request(
        API.format(ref=project_ref), data=body, method='POST',
        headers={'Authorization': 'Bearer ' + token,
                 'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            raw = r.read().decode('utf-8', 'replace')
    except urllib.error.HTTPError as e:
        detail = e.read().decode('utf-8', 'replace')[:600]
        raise RuntimeError(f'management API {e.code}: {detail}') from None
    if not raw.strip():
        return []
    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        return raw


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    mode = 'audit'
    target_mb = 750
    protect_year = 2024
    as_json = False
    it = iter(argv)
    for arg in it:
        if arg == '--mode':
            mode = next(it)
        elif arg == '--target-mb':
            target_mb = int(next(it))
        elif arg == '--protect-year':
            protect_year = int(next(it))
        elif arg == '--json':
            as_json = True
        else:
            print(f'unknown argument: {arg}', file=sys.stderr)
            return 2
    if mode not in FILES:
        print(f'--mode must be one of {sorted(FILES)}', file=sys.stderr)
        return 2

    token = os.environ.get('SUPABASE_ACCESS_TOKEN', '').strip()
    if not token:
        print('SUPABASE_ACCESS_TOKEN is not set '
              '(Supabase dashboard -> Account -> Access Tokens).', file=sys.stderr)
        return 2
    ref = os.environ.get('SUPABASE_PROJECT_REF', DEFAULT_REF).strip() or DEFAULT_REF

    sql = open(FILES[mode], encoding='utf-8').read()
    if mode != 'audit':
        sql = configure(sql, do_delete=(mode == 'apply'),
                        target_mb=target_mb, protect_year=protect_year)

    print(f'mode={mode} ref={ref} chars={len(sql)}', file=sys.stderr)
    rows = run_query(sql, token, ref, read_only=(mode == 'audit'))
    text = render(rows) if not as_json else json.dumps(rows, indent=1, ensure_ascii=False)
    print(text)

    summary = os.environ.get('GITHUB_STEP_SUMMARY')
    if summary:
        with open(summary, 'a', encoding='utf-8') as fh:
            fh.write(f'## storage {mode}\n\n{text}\n')
    return 0


if __name__ == '__main__':
    sys.exit(main())
