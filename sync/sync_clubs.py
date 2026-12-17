"""Sync district club profiles (vision/goals/BOD) -> Zone 7 club_profiles.

Policies:
  * vision / goals: fill-missing-only (agreed 2026-12-14) — a club's own
    website text is never overwritten; the portal only fills blanks.
  * board: portal-derived nightly (agreed 2026-12-17) — derive_board renders
    the board from the portal roster, so a new president/officer on the
    portal reaches the website without manual edits. Entries for people not
    on the portal roster are kept; an empty fetch or zero officers leaves
    the board untouched.

  * no club_profiles row        -> create from portal data
  * empty vision / goals        -> fill from the portal club profile page

Portal data sources (verified live 2026-12-14):
  * GET /software/api/clubsList          roster: id, name ("RAC …"), zone ("Zone VII")
  * GET /software/clubs/{id}             profile HTML: "Club Vision: …" + goals timeline
  * GET /software/api/membersList?query[ZoneID]=7   members w/ designation + profile_image

Runs nightly after sync_district.py in the district-sync workflow and by
hand:  python3 sync_clubs.py [--dry-run]
Auth reuses district_auth.py (session files locally, env creds in CI).
"""
import html as html_lib
import hashlib
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import district_auth as da  # noqa: E402

SUPABASE_URL = "https://pdlolyghlgztjrpxwytl.supabase.co"
# Public publishable key — the same one shipped in the site JS.
ANON_KEY = "sb_publishable_MNRC6w2H8lZ9OANmmntZaQ__OBFwqCj"
PROFILES_URL = SUPABASE_URL + "/rest/v1/club_profiles"
DIRECTORY_JS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "zone7-data.js")
MEMBERS_JSON_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data", "members-zone7.json")

CLUBS_LIST = "/software/api/clubsList"
MEMBERS_LIST = "/software/api/membersList"
PROFILE_PATH = "/software/clubs/{id}"
STORAGE_BUCKET = "project-images"
PORTAL_HOST = "my.rotaract3292.org"

GOAL_STATUSES = {"inprogress", "completed", "canceled"}
PLAIN_MEMBER = {"club member", "member", "general member", "n/a", ""}

# Admin-only member bio fields. The portal membersList API is undocumented and
# its key names drift, so each field lists candidate keys and then falls back to
# a contains-match over the whole row (e.g. "Blood Group" -> blood_group).
MEMBER_KEY_ALIASES = {
    "district_id": ("district_id", "districtid", "member_id", "memberid",
                    "rotaract_id", "rotaractid", "rtr_id", "rtrid", "member_code"),
    "blood_group": ("blood_group", "bloodgroup", "blood"),
    "profession": ("profession", "occupation"),
    "email": ("email", "email_address", "emailaddress", "e_mail"),
    "phone": ("phone", "phone_no", "phone_number", "mobile", "mobile_no",
              "mobile_number", "contact", "contact_no"),
    "joined": ("join_date", "joined", "joined_date", "joining_date",
               "date_of_join"),
}
MEMBER_KEY_CONTAINS = {
    "district_id": ("district", "memberid"),
    "blood_group": ("blood",),
    "profession": ("profession", "occupation"),
    "email": ("email",),
    "phone": ("phone", "mobile", "contact"),
    "joined": ("join",),
}


def _key_norm(k):
    return re.sub(r"[^a-z0-9]", "", str(k).lower())


def _member_field(m, field, normalized=None):
    norm = normalized if normalized is not None else {_key_norm(k): v for k, v in m.items()}
    for cand in MEMBER_KEY_ALIASES.get(field, ()):
        v = norm.get(_key_norm(cand))
        if v not in (None, "") and not isinstance(v, (dict, list)):
            return str(v).strip()
    for sub in MEMBER_KEY_CONTAINS.get(field, ()):
        for k, v in norm.items():
            if sub in k and v not in (None, "") and not isinstance(v, (dict, list)):
                return str(v).strip()
    return ""


# --------------------------------------------------------------------------
# Directory / naming
# --------------------------------------------------------------------------

def load_directory(path=DIRECTORY_JS):
    """slug -> display name, parsed from zone7-data.js CLUB_DIRECTORY."""
    text = open(path, encoding="utf-8").read()
    block = re.search(r"const CLUB_DIRECTORY = \{(.*?)\n\};", text, re.S)
    if not block:
        raise RuntimeError("CLUB_DIRECTORY not found in zone7-data.js")
    out = {}
    for slug, name in re.findall(r'(\w+):\s*\{[^}]*?name:\s*"([^"]+)"', block.group(1)):
        out[slug] = name
    if not out:
        raise RuntimeError("no clubs parsed from CLUB_DIRECTORY")
    return out


def norm_key(s):
    """Lenient club-name key: 'RAC New Road City Kathmandu' -> 'newroadcitykathmandu'."""
    s = (s or "").lower().strip()
    s = re.sub(r"^rotaract club of\s+", "", s)
    s = re.sub(r"^rac\s+", "", s)
    return re.sub(r"[^a-z0-9]", "", s)


_HONORIFICS = {"rtr", "rotaractor", "rotarian", "mr", "mrs", "ms", "dr", "miss"}


def _person_tokens(s):
    return [t for t in re.split(r"[^a-z0-9]+", (s or "").lower()) if t and t not in _HONORIFICS]


def _edit_distance(a, b):
    if a == b:
        return 0
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        for j, cb in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ca != cb)))
        prev = cur
    return prev[-1]


def person_matches(a, b):
    """Fuzzy person match tolerant of honorifics, middle names and typos.

    Portal vs website spellings drift ('Manoj Khati' vs 'Manoj Khati
    Chhetri', 'Hemant' vs 'Hemanta', 'Upadhaya' vs 'Upadhyaya').
    """
    ta, tb = _person_tokens(a), _person_tokens(b)
    if not ta or not tb:
        return False
    if set(ta) <= set(tb) or set(tb) <= set(ta):
        return True
    ja, jb = "".join(ta), "".join(tb)
    if ja.startswith(jb) or jb.startswith(ja):
        return True
    return ((ta[0] == tb[0] and _edit_distance(ta[-1], tb[-1]) <= 2)
            or (ta[-1] == tb[-1] and _edit_distance(ta[0], tb[0]) <= 2))


def norm_person(s):
    """Joined token key (honorifics dropped) — used for storage paths."""
    return "".join(_person_tokens(s))


def find_portal_person(name, bod):
    for m in bod or []:
        if person_matches(name, m.get("name")):
            return m
    return None


def best_portal_person(name, people):
    """Best match for `name`, preferring an exact normalized key.

    person_matches is deliberately loose (honorifics, middle names, typos), so
    a first-match can pick the wrong person among similar names ('Oshan' vs
    'Joshan Shrestha'). Exact normalized keys always win; fuzzy candidates are
    ranked by edit distance and an ambiguous tie returns None (never guess a
    face).
    """
    people = [p for p in (people or []) if isinstance(p, dict)]
    key = norm_person(name)
    if key:
        for p in people:
            if norm_person(p.get("name")) == key:
                return p
    joined = "".join(_person_tokens(name))

    def score(p):
        return _edit_distance(joined, "".join(_person_tokens(p.get("name"))))

    cands = sorted((p for p in people if person_matches(name, p.get("name"))), key=score)
    if not cands:
        return None
    if len(cands) > 1 and score(cands[0]) == score(cands[1]):
        return None
    return cands[0]


def slug_for_portal_name(portal_name, directory):
    """Best slug for a portal club name, or None (exact key, then contains)."""
    key = norm_key(portal_name)
    if not key:
        return None
    by_key = {norm_key(name): slug for slug, name in directory.items()}
    if key in by_key:
        return by_key[key]
    for k, slug in by_key.items():
        if key in k or k in key:
            return slug
    return None


def is_zone7(zone_value):
    """True for exactly 'Zone VII'/'Zone 7' (NOT VIII); None if no evidence."""
    if zone_value in (None, ""):
        return None
    tokens = str(zone_value).lower().replace("-", " ").split()
    if tokens == ["zone", "vii"] or tokens == ["zone", "7"] or zone_value == 7:
        return True
    if tokens and tokens[0] == "zone":
        return False
    return None


# --------------------------------------------------------------------------
# Portal payload shaping
# --------------------------------------------------------------------------

def rows_from(payload):
    """Extract the list inside a portal list response of unknown shape."""
    if isinstance(payload, list):
        return payload
    if isinstance(payload, dict):
        for k in ("data", "clubs", "results", "items", "rows"):
            v = payload.get(k)
            if isinstance(v, list):
                return v
            if isinstance(v, dict) and isinstance(v.get("data"), list):
                return v["data"]
    return []


def _strip_tags(fragment):
    text = re.sub(r"<script.*?</script>", " ", fragment, flags=re.S)
    text = re.sub(r"<style.*?</style>", " ", text, flags=re.S)
    text = re.sub(r"<[^>]+>", " ", text)
    return re.sub(r"\s+", " ", html_lib.unescape(text)).strip()


def parse_profile_html(page_html):
    """Vision + goals from a portal club profile page.

    Vision: text between 'Club Vision:' and 'Total Goals'.
    Goals: timeline items, title + badge status ('IN PROGRESS 0%' etc).
    """
    text = _strip_tags(page_html)
    vision = ""
    m = re.search(r"Club Vision:\s*(.*?)\s*Total Goals", text)
    if m:
        vision = m.group(1).strip()
    goals = []
    for title_html, badge in re.findall(
            r'kt-list-timeline__text[^"]*">(.*?)<span class="kt-badge[^"]*">(.*?)</span>',
            page_html, re.S):
        title = _strip_tags(title_html)
        status_raw = _strip_tags(badge).lower()
        if "cancel" in status_raw:
            status = "canceled"
        elif "complete" in status_raw:
            status = "completed"
        else:
            status = "inprogress"
        if title:
            goals.append({"t": title, "s": status})
    return {"vision": vision, "goals": goals}


def normalize_bod(member_rows):
    """Portal member rows -> website board entries (designated members only)."""
    out = []
    for m in member_rows or []:
        if not isinstance(m, dict):
            continue
        designation = str(m.get("designation") or "").strip()
        if designation.lower() in PLAIN_MEMBER:
            continue
        status = str(m.get("status") or m.get("status_text") or "").strip().lower()
        if status and status != "enabled":
            continue
        name = str(m.get("name") or "").strip()
        if not name:
            continue
        out.append({"name": name, "role": designation,
                    "photo": str(m.get("profile_image") or "").strip()})
    return out


def normalize_members(member_rows):
    """Portal member rows -> full admin-only member records.

    Unlike normalize_bod (which feeds the public board), this keeps EVERY
    member of the club plus bio fields that never appear on public pages:
    district id, blood group, profession, email, phone, status, joined.
    """
    out, seen = [], set()
    for m in member_rows or []:
        if not isinstance(m, dict):
            continue
        name = str(m.get("name") or "").strip()
        if not name:
            continue
        norm = {_key_norm(k): v for k, v in m.items()}
        district_id = _member_field(m, "district_id", norm)
        dedupe = district_id.lower() or name.lower()
        if dedupe in seen:
            continue
        seen.add(dedupe)
        status_raw = str(m.get("status") or m.get("status_text") or "").strip()
        out.append({
            "district_id": district_id,
            "name": name,
            "role": str(m.get("designation") or "").strip(),
            "photo": str(m.get("profile_image") or "").strip(),
            "blood_group": _member_field(m, "blood_group", norm),
            "profession": _member_field(m, "profession", norm),
            "email": _member_field(m, "email", norm),
            "phone": _member_field(m, "phone", norm),
            "status": "Active" if status_raw.lower() in ("", "enabled", "active") else status_raw.title(),
            "zone": str(m.get("zone") or "").strip(),
            "club": str(m.get("club") or "").strip(),
            "joined": _member_field(m, "joined", norm),
        })
    return out


def portal_club(row, profile=None, bod=None, members=None):
    return {
        "portal_id": row.get("id"),
        "name": row.get("name"),
        "zone": row.get("zone"),
        "vision": (profile or {}).get("vision", ""),
        "goals": (profile or {}).get("goals", []),
        "bod": bod or [],
        "members": members or [],
    }


# --------------------------------------------------------------------------
# Merge (the policy, as a pure function — unit-tested)
# --------------------------------------------------------------------------

def _blank(v):
    return v is None or (isinstance(v, str) and not v.strip()) or (isinstance(v, list) and not v)


def _members_sig(members):
    return json.dumps(members or [], sort_keys=True, default=str)


BOARD_EXCLUDE_DESIGNATIONS = {"past president", "club advisor"}


def complete_board(existing, portal_bod):
    """Append portal members missing from an existing board (one-off repair).

    Existing entries keep name/role/photo untouched except: blank role is
    filled from the portal match, missing photo is filled from the portal.
    Portal-only designations that clubs usually omit from boards
    (Past President, Club Advisor) are not appended.
    Returns (new_entries_board, changes[]).
    """
    changes = []
    notes = []
    raw_board = [dict(b) for b in (existing.get("board") or [])]
    board = []
    for entry in raw_board:
        if not (entry.get("name") or "").strip():
            changes.append("dropped fully-empty board entry")
            continue
        board.append(entry)
    for entry in board:
        p = find_portal_person(entry.get("name"), portal_bod)
        if not p:
            continue
        if not (entry.get("role") or "").strip() and (p.get("role") or "").strip():
            entry["role"] = p["role"]
            changes.append(f"role filled for {entry.get('name')}: {p['role']}")
        if not (entry.get("photo") or "").strip() and (p.get("photo") or "").strip():
            entry["photo"] = p["photo"]
            changes.append(f"board photo: filled for {entry.get('name')}")
    for m in portal_bod:
        if find_portal_person(m.get("name"), board):
            continue
        if (m.get("role") or "").strip().lower() in BOARD_EXCLUDE_DESIGNATIONS:
            notes.append(f"skipped (not a board post): {m.get('name')} ({m.get('role')})")
            continue
        board.append({"name": m["name"], "role": m["role"], "photo": m.get("photo") or ""})
        changes.append(f"board: +{m.get('name')} ({m.get('role')})")
    return board, changes, notes


BOARD_HONORARY_DESIGNATIONS = {"past president", "club advisor", "charter member"}


def _board_role_rank(role):
    """Sort bucket for a designation: President first, then the core offices."""
    r = (role or "").strip().lower()
    if "president elect" in r or "president-elect" in r:
        return 1
    if "immediate past" in r or r == "ipp" or "past president" in r:
        return 4
    if "vice president" in r or r == "vp":
        return 1
    if r in ("president", "club president", "charter president") or r.startswith("president"):
        return 0
    if "secretary" in r:
        return 2
    if "treasurer" in r:
        return 3
    return 5


def _board_sig(board):
    return json.dumps(
        [{"name": b.get("name") or "", "role": b.get("role") or "", "photo": b.get("photo") or ""}
         for b in (board or [])], sort_keys=True)


def derive_board(existing_board, portal_members):
    """Render the public board from the portal roster (portal wins).

    Officers are Active members with a real designation (not plain-member and
    not honorary). Same-person name/role/photo come from the portal, except a
    blank portal photo keeps the existing board photo. Existing entries for
    people absent from the portal roster are manual extras and are kept after
    the officers; entries for people now plain members drop off. Guards: an
    empty member fetch, or zero officers while a board exists, leaves the
    board untouched so a portal outage can never blank it.
    Returns (board, changes[]); changes is empty when nothing would change.
    """
    existing = [dict(b) for b in (existing_board or []) if isinstance(b, dict)]
    members = [m for m in (portal_members or []) if isinstance(m, dict) and (m.get("name") or "").strip()]
    if not members:
        return existing, (["board: kept (no portal members fetched)"] if existing else [])
    officers_src = [
        m for m in members
        if str(m.get("status") or "Active").strip().lower() == "active"
        and (m.get("role") or "").strip().lower() not in PLAIN_MEMBER
        and (m.get("role") or "").strip().lower() not in BOARD_HONORARY_DESIGNATIONS
    ]
    if not officers_src and existing:
        return existing, ["board: kept (no officers on portal)"]
    officers = []
    for m in officers_src:
        photo = (m.get("photo") or "").strip()
        if not photo:
            prev = best_portal_person(m.get("name"), existing)
            if prev:
                photo = (prev.get("photo") or "").strip()
        officers.append({"name": (m.get("name") or "").strip(),
                         "role": (m.get("role") or "").strip(),
                         "photo": photo})
    officers.sort(key=lambda e: (_board_role_rank(e["role"]), e["role"].lower(), e["name"].lower()))
    extras, dropped = [], []
    for entry in existing:
        name = (entry.get("name") or "").strip()
        if not name:
            dropped.append("(empty entry)")
            continue
        if best_portal_person(name, officers_src):
            continue  # consumed: the portal version is already in officers
        if best_portal_person(name, members):
            dropped.append(name)  # on the roster but no longer an officer
            continue
        extras.append(entry)
    board = officers + extras
    if _board_sig(board) == _board_sig(existing):
        return existing, []
    changes = [f"board: derived {len(officers)} officer(s) from portal"]
    if extras:
        changes.append(f"board: kept {len(extras)} manual entr{'y' if len(extras) == 1 else 'ies'} "
                       f"({', '.join(e.get('name') or '' for e in extras)})")
    if dropped:
        changes.append(f"board: dropped {len(dropped)} ({', '.join(dropped)})")
    return board, changes


def merge_profile(existing, portal, slug):
    """Return (row_or_None, changes[]). None row = nothing to write.

    existing: current club_profiles row dict, or None if the club has none.
    portal:   output of portal_club().
    """
    changes = []
    if existing is None:
        board, board_changes = derive_board([], portal.get("members") or [])
        row = {
            "club_slug": slug,
            "board": board,
            "about": "",
            "vision": (portal["vision"] or "").strip(),
            "goals": portal["goals"],
            "members": portal.get("members") or [],
        }
        changes.extend(board_changes)
        if row["vision"]:
            changes.append("vision: filled from portal")
        if row["goals"]:
            changes.append(f"goals: +{len(row['goals'])} from portal")
        if row["members"]:
            changes.append(f"members: +{len(row['members'])} from portal")
        return (row if changes else None), changes

    row = {
        "club_slug": slug,
        "board": existing.get("board") or [],
        "about": existing.get("about") or "",
        "vision": existing.get("vision") or "",
        "goals": existing.get("goals") or [],
        "members": existing.get("members") or [],
    }
    # Admin-only roster mirror: refreshed when the portal returns members,
    # never wiped by an empty/failed fetch (those keep the stored list).
    portal_members = portal.get("members") or []
    if portal_members and _members_sig(portal_members) != _members_sig(row["members"]):
        row["members"] = portal_members
        changes.append(f"members: {len(portal_members)} refreshed from portal")
    if _blank(row["vision"]) and (portal["vision"] or "").strip():
        row["vision"] = portal["vision"].strip()
        changes.append("vision: filled from portal")
    if _blank(row["goals"]) and portal["goals"]:
        row["goals"] = portal["goals"]
        changes.append(f"goals: +{len(portal['goals'])} from portal")
    # Board is portal-derived nightly (see derive_board); vision/goals above
    # stay fill-missing-only.
    row["board"], board_changes = derive_board(row["board"], portal_members)
    changes.extend(board_changes)
    return (row if changes else None), changes


# --------------------------------------------------------------------------
# Supabase
# --------------------------------------------------------------------------

def _sb_headers(extra=None):
    h = {"apikey": ANON_KEY, "Authorization": f"Bearer {ANON_KEY}"}
    if extra:
        h.update(extra)
    return h


def fetch_profiles():
    req = urllib.request.Request(PROFILES_URL + "?select=*", headers=_sb_headers())
    with urllib.request.urlopen(req, timeout=60) as r:
        return {row["club_slug"]: row for row in json.load(r)}


def upsert_profile(row):
    payload = dict(row)
    payload["updated"] = int(time.time() * 1000)
    req = urllib.request.Request(
        PROFILES_URL + "?on_conflict=club_slug",
        data=json.dumps(payload).encode(),
        headers=_sb_headers({"Content-Type": "application/json",
                             "Prefer": "resolution=merge-duplicates,return=representation"}),
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=60) as r:
        r.read()


# --------------------------------------------------------------------------
# Photo rehosting (portal serves images with Cross-Origin-Resource-Policy:
# same-site, so browsers block them on our domain — mirror them into storage)
# --------------------------------------------------------------------------

def is_portal_photo(url):
    try:
        return urllib.parse.urlparse(url or "").netloc == PORTAL_HOST
    except Exception:
        return False


def _photo_ext(url, content_type=""):
    path = urllib.parse.urlparse(url or "").path.lower()
    for ext in (".jpg", ".jpeg", ".png", ".webp"):
        if path.endswith(ext):
            return ext
    ct = (content_type or "").lower()
    if "png" in ct:
        return ".png"
    if "webp" in ct:
        return ".webp"
    return ".jpg"


def board_photo_path(slug, person_name, ext):
    key = norm_person(person_name) or "member"
    return f"board/{slug}-{key}{ext}"


def member_photo_path(slug, person_name, ext):
    key = norm_person(person_name) or "member"
    return f"members/{slug}-{key}{ext}"


def public_storage_url(path):
    return f"{SUPABASE_URL}/storage/v1/object/public/{STORAGE_BUCKET}/{path}"


def _upload_storage(path, data, content_type):
    req = urllib.request.Request(
        f"{SUPABASE_URL}/storage/v1/object/{STORAGE_BUCKET}/{path}",
        data=data,
        headers=_sb_headers({"Content-Type": content_type or "image/jpeg",
                             "x-upsert": "true",
                             # Objects default to private,no-cache, which makes the
                             # browser revalidate every image on every view. A year
                             # of caching keeps repeat views off Supabase (egress).
                             "cache-control": "max-age=31536000"}),
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=60) as r:
        r.read()


def _versioned_path(path, data):
    """Content-addressed suffix for a storage path.

    The bucket's anon policy allows INSERT but not UPDATE, so re-uploading to
    an existing path fails with an RLS 403. A hash suffix makes every upload a
    fresh object, and identical bytes keep the same path (reused, not re-sent).
    """
    base, ext = os.path.splitext(path)
    return f"{base}-{hashlib.sha1(data).hexdigest()[:8]}{ext}"


def _object_exists(path):
    req = urllib.request.Request(public_storage_url(path), method="HEAD",
                                 headers=_sb_headers())
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return r.status == 200
    except Exception:
        return False


def rehost_board_photos(row, opener, _fetch=None, _upload=None, _exists=None):
    """Replace portal-hosted board AND member photos with rehosted storage URLs.

    Returns (new_row, rehosted_count). Failures keep the portal URL.
    """
    fetch_bytes = _fetch or (lambda u: _download(opener, u))
    upload = _upload or _upload_storage
    exists = _exists or _object_exists
    slug = row["club_slug"]
    new_row = dict(row)
    total = 0

    def _rehost(entries, path_fn):
        nonlocal total
        out = []
        for entry in entries or []:
            entry = dict(entry)
            photo = entry.get("photo") or ""
            if is_portal_photo(photo):
                try:
                    data, ctype = fetch_bytes(photo)
                    path = _versioned_path(
                        path_fn(slug, entry.get("name") or "",
                                _photo_ext(photo, ctype)), data)
                    if not exists(path):
                        upload(path, data, ctype)
                    entry["photo"] = public_storage_url(path)
                    total += 1
                except Exception as e:
                    print(f"  rehost failed for {slug}/{entry.get('name')}: {e} "
                          f"url={photo[:110]}", flush=True)
            out.append(entry)
        return out

    # Members first: board officers then reuse the same storage objects
    # (matched by person) instead of a second download to board/. Board
    # entries with no member match (manual extras) rehost as before.
    if "members" in row:
        new_row["members"] = _rehost(row.get("members"), member_photo_path)
    remapped = []
    for entry in row.get("board") or []:
        entry = dict(entry)
        person = best_portal_person(entry.get("name"), new_row.get("members") or [])
        if person and (person.get("photo") or "").strip() \
                and not is_portal_photo(person.get("photo")):
            entry["photo"] = person["photo"]
        remapped.append(entry)
    new_row["board"] = _rehost(remapped, board_photo_path)
    return new_row, total


def build_members_directory(final_rows, directory, previous=None):
    """Privacy-safe /members directory entries from rehosted final rows.

    Only name/club/role/photo/joined/year ever leave the DB here — never
    email/phone/blood group/profession. Photos are published only when they
    are rehosted storage URLs; portal-hosted URLs are blanked (consumers
    fall back to initials). The portal membersList carries no join dates, so
    `previous` (the existing directory entries) supplies `joined`/`join_year`
    for the same person + club when the fresh row has none.
    """
    storage_prefix = public_storage_url("")  # .../object/public/project-images/
    prior = {}
    for e in previous or []:
        if isinstance(e, dict) and e.get("club_slug"):
            prior[(e["club_slug"], norm_person(e.get("name")))] = e
    out = []
    for slug in sorted(final_rows or {}):
        row = final_rows[slug] or {}
        club_name = (directory or {}).get(slug, "")
        club = "RAC " + (club_name[len("Rotaract Club of "):] if club_name.startswith("Rotaract Club of ") else club_name or slug)
        for m in row.get("members") or []:
            if not isinstance(m, dict):
                continue
            if str(m.get("status") or "Active").strip().lower() != "active":
                continue
            name = (m.get("name") or "").strip()
            if not name:
                continue
            photo = (m.get("photo") or "").strip()
            if not photo.startswith(storage_prefix):
                photo = ""
            joined = str(m.get("joined") or "")
            old = prior.get((slug, norm_person(name))) or {}
            if not joined:
                joined = str(old.get("joined") or "")
            entry = {"name": name, "club": club, "club_slug": slug,
                     "role": (m.get("role") or "").strip() or "N/A",
                     "photo": photo, "joined": joined}
            year = re.search(r"(?:19|20)\d{2}", joined)
            if year:
                entry["join_year"] = int(year.group(0))
            elif old.get("join_year"):
                entry["join_year"] = old["join_year"]
            out.append(entry)
    out.sort(key=lambda e: (e["club_slug"], e["name"].lower()))
    return out


def write_members_directory(entries, path=MEMBERS_JSON_PATH):
    """Write the directory JSON atomically (temp file + replace)."""
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(entries, f, indent=1, ensure_ascii=False)
        f.write("\n")
    os.replace(tmp, path)


def _download(opener, url):
    req = urllib.request.Request(url, headers=da.UA)
    try:
        with opener.open(req, timeout=60) as r:
            return r.read(), r.headers.get_content_type()
    except Exception:
        # Portal images are public GETs. A stale/expired district session can
        # make the authenticated opener fail (observed HTTP 400), so retry
        # cookie-less before giving up.
        with da.make_opener(cookies=[]).open(req, timeout=60) as r:
            return r.read(), r.headers.get_content_type()


# --------------------------------------------------------------------------
# Portal fetch
# --------------------------------------------------------------------------

def fetch_portal_clubs():
    """All district clubs (single bare-list response), deduped by id."""
    payload = da.api_get(CLUBS_LIST, {"pagination[page]": 1, "pagination[perpage]": 50})
    seen, out = set(), []
    for row in rows_from(payload):
        if isinstance(row, dict) and row.get("id") not in seen:
            seen.add(row.get("id"))
            out.append(row)
    return out


def fetch_zone_members():
    """Every Zone VII member row (membersList ignores perpage; pages of ~10)."""
    out, seen_ids, page = [], set(), 1
    while page <= 300:
        payload = da.api_get(MEMBERS_LIST, {
            "pagination[page]": page,
            "pagination[perpage]": 10,
            "query[ZoneID]": 7,
        })
        batch = [r for r in rows_from(payload) if isinstance(r, dict)]
        fresh = [r for r in batch if r.get("id") not in seen_ids]
        if not fresh:
            break
        for r in fresh:
            seen_ids.add(r.get("id"))
        out.extend(fresh)
        if len(batch) < 10:
            break
        page += 1
    return out


def fetch_profile(portal_id, opener):
    path = PROFILE_PATH.format(id=portal_id)
    req = urllib.request.Request(da.BASE + path, headers=da.UA)
    page_html = opener.open(req, timeout=30).read().decode("utf-8", "ignore")
    return parse_profile_html(page_html)


# --------------------------------------------------------------------------
# Main
# --------------------------------------------------------------------------

def build_updates(portal_rows, existing, directory, profile_fetcher, members_by_slug):
    """Return (updates, report_lines).

    Exact name matches claim their slug in pass 1; fuzzy contains-matches
    only claim still-unclaimed slugs in pass 2 (so e.g. a '(OLD)' duplicate
    club can never shadow the real one).
    """
    updates, report = [], []
    by_key = {norm_key(name): slug for slug, name in directory.items()}
    candidates = []  # (is_exact, row)
    for raw in portal_rows:
        if not isinstance(raw, dict):
            continue
        if is_zone7(raw.get("zone")) is False:
            continue
        key = norm_key(raw.get("name"))
        exact = key in by_key
        candidates.append((0 if exact else 1, raw))
    candidates.sort(key=lambda c: c[0])

    seen_slugs = set()
    for _, raw in candidates:
        name = raw.get("name")
        slug = slug_for_portal_name(name, directory)
        if not slug:
            report.append(f"UNMATCHED portal club: {name!r} (id={raw.get('id')})")
            continue
        if slug in seen_slugs:
            report.append(f"{slug}: duplicate portal row skipped ({name!r}, id={raw.get('id')})")
            continue
        seen_slugs.add(slug)
        try:
            profile = profile_fetcher(raw.get("id")) or {}
        except Exception as e:
            profile = {}
            report.append(f"{slug}: profile fetch failed ({e}) — vision/goals skipped")
        club = portal_club(raw, profile, normalize_bod(members_by_slug.get(slug, [])),
                           normalize_members(members_by_slug.get(slug, [])))
        row, changes = merge_profile(existing.get(slug), club, slug)
        if row:
            updates.append(row)
            report.append(f"{slug}: " + "; ".join(changes))
        else:
            report.append(f"{slug}: up to date")
    for slug in sorted(set(directory) - seen_slugs):
        report.append(f"{slug}: not a Zone VII portal club (left untouched)")
    return updates, report


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    dry = "--dry-run" in argv
    directory = load_directory()
    if "--complete-boards" in argv:
        # One-off repair: append portal members missing from existing boards.
        existing = fetch_profiles()
        members = fetch_zone_members()
        print(f"Zone VII members fetched: {len(members)}", flush=True)
        members_by_slug = {}
        for m in members:
            slug = slug_for_portal_name(m.get("club"), directory)
            if slug:
                members_by_slug.setdefault(slug, []).append(m)
        opener = da.make_opener(cookies=[])
        changed = 0
        for slug, row in sorted(existing.items()):
            bod = normalize_bod(members_by_slug.get(slug, []))
            if not bod:
                continue
            base = {"club_slug": slug, "board": row.get("board") or [],
                    "about": row.get("about") or "", "vision": row.get("vision") or "",
                    "goals": row.get("goals") or []}
            new_board, changes, notes = complete_board(base, bod)
            for c in changes:
                print(f"{slug}: {c}", flush=True)
            if not changes:
                for nt in notes:
                    print(f"{slug}: {nt}", flush=True)
                print(f"{slug}: board complete", flush=True)
                continue
            base["board"] = new_board
            if dry:
                changed += 1
                continue
            new_row, n = rehost_board_photos(base, opener)
            if n:
                print(f"{slug}: rehosted {n} board photo(s) to storage", flush=True)
            upsert_profile(new_row)
            changed += 1
        print(f"done: {changed} row(s) {'would be ' if dry else ''}updated", flush=True)
        return 0
    if "--rehost-only" in argv:
        # No portal login needed: profile images are public GETs server-side.
        existing = fetch_profiles()
        opener = da.make_opener(cookies=[])
        changed = 0
        for slug, row in sorted(existing.items()):
            n_board = sum(1 for b in row.get("board") or [] if is_portal_photo(b.get("photo")))
            n_members = sum(1 for m in row.get("members") or [] if is_portal_photo(m.get("photo")))
            if not n_board and not n_members:
                continue
            if dry:
                print(f"{slug}: {n_board} board + {n_members} member portal photo(s) would be rehosted", flush=True)
                changed += 1
                continue
            base = {"club_slug": slug, "board": row.get("board") or [],
                    "about": row.get("about") or "", "vision": row.get("vision") or "",
                    "goals": row.get("goals") or []}
            if "members" in row:
                base["members"] = row.get("members") or []
            new_row, n = rehost_board_photos(base, opener)
            print(f"{slug}: rehosted {n} photo(s) to storage", flush=True)
            if n:
                upsert_profile(new_row)
                changed += 1
        print(f"done: {changed} row(s) {'would be ' if dry else ''}updated", flush=True)
        return 0
    portal_rows = fetch_portal_clubs()
    print(f"portal clubs fetched: {len(portal_rows)}", flush=True)
    members = fetch_zone_members()
    print(f"Zone VII members fetched: {len(members)}", flush=True)
    if members:
        # Key names only (never values) so the CI log shows what the portal
        # API actually returns; the tolerant mapping above then gets tuned.
        member_keys = set()
        for m in members:
            member_keys.update(str(k) for k, v in m.items() if v not in (None, "", [], {}))
        print("member fields available: " + ", ".join(sorted(member_keys)), flush=True)
    members_by_slug = {}
    for m in members:
        slug = slug_for_portal_name(m.get("club"), directory)
        if slug:
            members_by_slug.setdefault(slug, []).append(m)
    existing = fetch_profiles()
    opener = da.make_opener()
    updates, report = build_updates(
        portal_rows, existing, directory,
        profile_fetcher=lambda pid: fetch_profile(pid, opener),
        members_by_slug=members_by_slug,
    )
    # Final row set: existing profiles overlaid with merge updates, then any
    # portal-hosted board photos rehosted into storage (also fixes rows the
    # merge itself considered up-to-date).
    final = {slug: {**r, "club_slug": slug, "board": [dict(b) for b in (r.get("board") or [])],
                    "about": r.get("about") or "", "vision": r.get("vision") or "",
                    "goals": r.get("goals") or []}
             for slug, r in existing.items()}
    for u in updates:
        final[u["club_slug"]] = u
    to_upsert = []
    rehosted_rows = {}
    for slug, row in sorted(final.items()):
        if dry:
            n_portal = sum(1 for b in row.get("board") or [] if is_portal_photo(b.get("photo")))
            changed = slug not in existing or _row_sig(row) != _row_sig(existing[slug])
            if changed:
                to_upsert.append(row)
            if n_portal:
                report.append(f"{slug}: {n_portal} portal photo(s) would be rehosted")
        else:
            new_row, n = rehost_board_photos(row, opener)
            rehosted_rows[slug] = new_row
            if n:
                report.append(f"{slug}: rehosted {n} board photo(s) to storage")
            if slug not in existing or _row_sig(new_row) != _row_sig(existing[slug]):
                to_upsert.append(new_row)
    for line in report:
        print(line, flush=True)
    if dry:
        print(f"dry-run: {len(to_upsert)} row(s) would be upserted", flush=True)
        return 0
    for row in to_upsert:
        upsert_profile(row)
        print(f"upserted {row['club_slug']}", flush=True)
    # Regenerate the public members directory from the rehosted roster. A
    # write failure is reported but never fails the sync (next night retries);
    # an empty result (portal fetch failed zone-wide) leaves the file alone.
    try:
        previous = []
        try:
            with open(MEMBERS_JSON_PATH, encoding="utf-8") as f:
                previous = json.load(f)
        except Exception:
            previous = []
        entries = build_members_directory(rehosted_rows, directory, previous)
        if entries:
            write_members_directory(entries)
            print(f"members directory: {len(entries)} entries written", flush=True)
        else:
            print("members directory: skipped (no members fetched)", flush=True)
    except Exception as e:
        print(f"members directory: write failed ({e}) — will retry next run", flush=True)
    print(f"done: {len(to_upsert)} row(s) updated", flush=True)
    return 0


def _row_sig(row):
    return json.dumps({k: row.get(k) for k in ("board", "about", "vision", "goals", "members")},
                      sort_keys=True, default=str)


if __name__ == "__main__":
    raise SystemExit(main())
