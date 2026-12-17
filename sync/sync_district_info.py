"""Sync the official district site (rotaract3292.org) -> data/district-info.json.

The District Overview page used to be hand-coded per Rotary year. This sync
makes it year-proof: it reads the district's public pages (homepage, leaders,
resources) plus the Vision/Mission/Goals PDF, and writes one JSON file the
page renders at runtime.

Fully-automatic safety (agreed 2026-12-17):
  * write only when the theme parses, a DRR is found and >= 20 leader cards
    were parsed;
  * within the same RY a field that fails to parse keeps its last good value;
  * on a new RY, year-scoped fields are replaced only by successful parses
    (a failed one is omitted, so the page shows "not published yet" instead
    of last year's data) while documents carry over;
  * the vision PDF is discovered by link title, never by a year-stamped
    filename.

Runs nightly in district-sync.yml and by hand:
    python3 sync_district_info.py [--dry-run]
No login needed: the district site is public.
"""
import html as html_lib
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request

BASE = "https://rotaract3292.org"
INFO_JSON_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)),
                              "..", "data", "district-info.json")
UA = "Mozilla/5.0 (compatible; Zone7Sync/1.0; +https://zone7rotaract3292.vercel.app)"

_RY = re.compile(r"(\d{4})\s*[-\u2013]\s*(\d{2})")


def _text(fragment):
    s = re.sub(r"<[^>]+>", " ", fragment or "")
    s = html_lib.unescape(s)
    return re.sub(r"\s+", " ", s).strip()


def _ry_match(m):
    return f"{m.group(1)}-{m.group(2)}" if m else None


# --------------------------------------------------------------------------
# Parsers (pure, fixture-tested)
# --------------------------------------------------------------------------

def parse_ry(page_html):
    """Rotary year, from the theme heading or any 'RY YYYY-YY' token."""
    text = html_lib.unescape(page_html or "")  # '2024&ndash;25' -> '2024–25'
    m = re.search(r"Rotaract Theme\s*" + _RY.pattern, text)
    if not m:
        m = re.search(r"RY\s*" + _RY.pattern, text)
    return _ry_match(m)


def parse_theme(page_html):
    """Theme label (pillars), RI president and the district quote."""
    html = page_html or ""
    pillars = [_text(p) for p in re.findall(r'class="theme-pillar"[^>]*>(.*?)</span>', html, re.S)]
    label = " | ".join(p for p in pillars if p)
    m = re.search(r"Rotary International President.*?<h2[^>]*>(.*?)</h2>", html, re.S)
    ri_president = _text(m.group(1)) if m else ""
    m = re.search(r'class="quote-block[^"]*"[^>]*>(.*?)</p>', html, re.S)
    quote = _text(m.group(1)).strip('"“” ') if m else ""
    return {"label": label, "ri_president": ri_president, "quote": quote}


_CARD = re.compile(
    r'<h3 class="card-title[^"]*">(.*?)</h3>\s*'
    r'<p class="card-subtitle[^"]*">(.*?)</p>(.*?)(?=<h3 class="card-title|$)',
    re.S)


def _short_key(s):
    return re.sub(r"[^A-Z0-9]", "", (s or "").upper())


def role_short(role):
    """Canonical short code: parenthesized abbreviation wins ('DRR-E'->DRRE)."""
    role = role or ""
    m = re.search(r"\(([^)]+)\)", role)
    if m:
        return _short_key(m.group(1))
    low = role.lower()
    if "immediate past" in low and "representative" in low:
        return "IPDRR"
    if "representative" in low and "elect" in low:
        return "DRRE"
    if "district rotaract representative" in low:
        return "DRR"
    words = re.findall(r"[A-Za-z]+", role)
    return "".join(w[0] for w in words).upper()[:6] or "MEMBER"


def parse_leaders(page_html):
    """Leader cards -> [{name, role, short, club}], all duplicates kept."""
    out = []
    for m in _CARD.finditer(page_html or ""):
        name, role, rest = _text(m.group(1)), _text(m.group(2)), m.group(3)
        if not name:
            continue
        cm = re.search(r"Rotaract Club of\s*([^<]+)", _text(rest))
        out.append({"name": name, "role": role, "short": role_short(role),
                    "club": ("Rotaract Club of " + cm.group(1).strip()) if cm else ""})
    return out


def pick_leader(leaders, short):
    for l in leaders or []:
        if l.get("short") == short:
            return l.get("name")
    return None


def parse_zrrs(leaders):
    """ZRRs with their zone label parsed from the role text."""
    out = []
    for l in leaders or []:
        if l.get("short") != "ZRR":
            continue
        m = re.search(r"Zone\s+([IVXLC]+)", l.get("role") or "")
        out.append({"zone": "Zone " + m.group(1) if m else "",
                    "name": l.get("name"), "club": l.get("club") or ""})
    return out


def parse_resources(page_html):
    """Document preview cards -> [{title, url}] (absolute URLs)."""
    out, seen = [], set()
    for m in re.finditer(
            r'<a href="([^"]+)"[^>]*class="resource-preview-card"[^>]*>\s*<img[^>]*>\s*'
            r'<div[^>]*>\s*<h3[^>]*>(.*?)</h3>', page_html or "", re.S):
        url, title = m.group(1).strip(), _text(m.group(2))
        if url in seen:
            continue
        seen.add(url)
        out.append({"title": title, "url": url if url.startswith("http") else BASE + "/" + url.lstrip("/")})
    return out


def vision_pdf_url(documents):
    for d in documents or []:
        if "vision" in (d.get("title") or "").lower() and (d.get("url") or "").endswith(".pdf"):
            return d["url"]
    return None


_GOAL_LINE = re.compile(r"^\s*(?:(?:\d+[.)]|[-•*])\s*(.+)|(?:\d+\s+)?Goal\s+\d+\s*:\s*(.+))$")


def parse_goals(text):
    """Goal titles from the vision PDF text; noise dropped.

    Handles both numbered/bulleted lines and the district PDF's
    'N Goal N: Title' headings.
    """
    goals = []
    for line in (text or "").splitlines():
        m = _GOAL_LINE.match(line.strip())
        if not m:
            continue
        g = re.sub(r"\s+", " ", m.group(1) or m.group(2)).strip(" .;")
        if len(g) >= 4 and g not in goals:
            goals.append(g)
    return goals


# --------------------------------------------------------------------------
# Build with guards (pure, unit-tested)
# --------------------------------------------------------------------------

def build_info(pages, vision_text, previous):
    """Return (info_or_None, changes[]). None = refused, nothing to write."""
    pages = pages or {}
    previous = previous or {}
    changes = []

    theme = parse_theme(pages.get("home") or "")
    ry = parse_ry(pages.get("home") or "") or parse_ry(vision_text or "")
    leaders = parse_leaders(pages.get("leaders") or "")
    home_leaders = parse_leaders(pages.get("home") or "")
    seen = {(l["name"], l["role"]) for l in leaders}
    leaders += [l for l in home_leaders if (l["name"], l["role"]) not in seen]
    documents = parse_resources(pages.get("resources") or "")
    goals = parse_goals(vision_text or "")

    same_year = bool(previous) and previous.get("ry") == ry
    drr = pick_leader(leaders, "DRR")
    resolved_theme = theme.get("label") or (
        (previous.get("theme") or {}).get("label") if same_year else None)
    resolved_drr = drr or (previous.get("drr") if same_year else None)
    resolved_leaders = leaders or (previous.get("leaders") if same_year else [])
    if not resolved_theme or not resolved_drr or len(resolved_leaders) < 20:
        return None, [f"refused (theme={'ok' if resolved_theme else 'missing'}, "
                      f"drr={'ok' if resolved_drr else 'missing'}, "
                      f"leaders={len(resolved_leaders)})"]

    info = {"ry": ry or previous.get("ry"), "fetched_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "source": {"home": BASE + "/", "leaders": BASE + "/leaders.html",
                       "resources": BASE + "/resources.html"}}

    def keep(key, value, old_key=None):
        old = previous.get(old_key or key)
        if not value and same_year and old:
            info[key] = old
            changes.append(f"{key}: kept last good")
        elif value:
            info[key] = value
            if value != old:
                changes.append(f"{key}: updated")
        else:
            changes.append(f"{key}: not published yet")

    # Theme is a dict: a blank label means "failed to parse", not a value.
    old_theme = previous.get("theme")
    if theme.get("label"):
        info["theme"] = theme
        if theme != old_theme:
            changes.append("theme: updated")
    elif same_year and old_theme:
        info["theme"] = old_theme
        changes.append("theme: kept last good")
    else:
        changes.append("theme: not published yet")
    keep("leaders", leaders)
    for short, key in (("DRR", "drr"), ("DRRE", "drr_elect"), ("IPDRR", "ipdrr"), ("DG", "dg")):
        keep(key, pick_leader(leaders, short))
    keep("zrrs", parse_zrrs(leaders))
    if documents:
        info["documents"] = documents
        if documents != previous.get("documents"):
            changes.append("documents: updated")
    else:
        info["documents"] = previous.get("documents") or []
        changes.append("documents: kept" if info["documents"] else "documents: none")
    if goals:
        info["vision"] = {"goals": goals, "source_pdf": vision_pdf_url(documents),
                          "text": (vision_text or "")[:20000]}
        changes.append(f"vision: {len(goals)} goal(s)")
    elif same_year and previous.get("vision"):
        info["vision"] = previous["vision"]
        changes.append("vision: kept last good")
    else:
        changes.append("vision: not published yet (PDF text unavailable)")

    if previous.get("ry") and ry and previous["ry"] != ry:
        changes.append(f"RY {previous['ry']} -> {ry}: year fields replaced from source")
    if _same_payload(info, previous):
        return info, changes + ["no content change"]
    return info, changes


def _same_payload(info, previous):
    a = {k: v for k, v in (info or {}).items() if k != "fetched_at"}
    b = {k: v for k, v in (previous or {}).items() if k != "fetched_at"}
    return json.dumps(a, sort_keys=True, default=str) == json.dumps(b, sort_keys=True, default=str)


def write_info(info, path=INFO_JSON_PATH):
    """Atomic write; skips identical content. Returns True when written."""
    try:
        with open(path, encoding="utf-8") as f:
            previous = json.load(f)
    except Exception:
        previous = None
    if previous is not None and _same_payload(info, previous):
        return False
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(info, f, indent=1, ensure_ascii=False)
        f.write("\n")
    os.replace(tmp, path)
    return True


# --------------------------------------------------------------------------
# Network
# --------------------------------------------------------------------------

def quote_url(url):
    """Percent-encode unsafe characters (district PDF filenames contain spaces)."""
    return urllib.parse.quote(url, safe=":/?#[]@!$&'()*+,;=%")


def _get(url):
    req = urllib.request.Request(quote_url(url), headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read()


def fetch_pages(base=BASE):
    return {"home": _get(base + "/").decode("utf-8", "replace"),
            "leaders": _get(base + "/leaders.html").decode("utf-8", "replace"),
            "resources": _get(base + "/resources.html").decode("utf-8", "replace")}


def fetch_pdf_text(url):
    """Extract the PDF's text; '' when pypdf is missing or the fetch fails."""
    if not url:
        return ""
    try:
        import io
        from pypdf import PdfReader
        data = _get(url)
        reader = PdfReader(io.BytesIO(data))
        return "\n".join((page.extract_text() or "") for page in reader.pages)
    except Exception as e:
        print(f"vision PDF text unavailable ({e})", flush=True)
        return ""


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    dry = "--dry-run" in argv
    pages = fetch_pages()
    documents = parse_resources(pages.get("resources") or "")
    vision_text = fetch_pdf_text(vision_pdf_url(documents))
    try:
        with open(INFO_JSON_PATH, encoding="utf-8") as f:
            previous = json.load(f)
    except Exception:
        previous = None
    info, changes = build_info(pages, vision_text, previous)
    for c in changes:
        print(c, flush=True)
    if info is None:
        print("nothing written (guards refused)", flush=True)
        return 1
    if dry:
        print("dry-run: would " + ("write" if not previous or not _same_payload(info, previous) else "not write")
              + f" {INFO_JSON_PATH}", flush=True)
        print(json.dumps({k: v for k, v in info.items() if k not in ("leaders", "vision")},
                         indent=1, ensure_ascii=False)[:1500], flush=True)
        return 0
    wrote = write_info(info)
    print(("wrote " if wrote else "unchanged ") + INFO_JSON_PATH, flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
