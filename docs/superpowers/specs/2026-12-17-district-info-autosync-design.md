# Design: auto-updating District Overview from the official district site

**Date:** 2026-12-17
**Status:** approved design (pending spec review)
**Repo:** zone7rotaract3292 (live site `zone7rotaract3292.vercel.app`)

## Problem

`district-overview.html` (embedded in Club Admin as "District Overview") is
hand-coded for Rotary Year 2026-27: theme, RI president, DRR/DRR-E/IPDRR/DG,
the leadership chain, ADRR/RRC assignments, ZRR list, 10 goals, and the
district budget are literals in the HTML. Every July the district gets a new
theme, a new DRR and a new vision, and the page silently shows last year's
data until someone edits it by hand.

The official district site `rotaract3292.org` publishes the current year's
theme, RI president, full district committee (`leaders.html`, 68 members +
5 RRC + 20 ZRR on 2026-12-17), and the Vision/Mission/Goals PDF
(`resources.html`). It does **not** publish the district budget.

## Decisions (with the site owner, 2026-12-17)

1. **Fully automatic updates** from the official district site (no yearly
   human step).
2. **Budget rule:** keep the RY 2026-27 budget while the synced year is
   2026-27; when a newer year is detected and no budget is disclosed, drop
   the budget and show the district financial documents instead.
3. **Approach A:** a nightly parser writes a committed JSON file; the page
   renders from it at runtime. No DB migration; full history in git.

## Design

### 1. Data contract — `data/district-info.json`

Committed, rewritten only when content changes. Shape:

```json
{
  "ry": "2026-27",
  "fetched_at": "2026-12-17T02:30:00Z",
  "source": {"home": "https://rotaract3292.org/",
             "leaders": "https://rotaract3292.org/leaders.html",
             "resources": "https://rotaract3292.org/resources.html"},
  "theme": {"label": "Integrity | Vision | Leadership",
            "ri_president": "Olayinka Hakeem Babalola", "quote": "…"},
  "leaders": [{"name": "Rtr. Suraj Bhandari", "role": "District Secretary (DS)",
               "short": "DS", "club": "Rotaract Club of Bharatpur Height"}],
  "drr": "Rtr. Prakash Sharma Gaire", "drr_elect": "Rtr. Gaurav Subedi",
  "ipdrr": "Rtr. Dinesh Gaire", "dg": "Rtn. Vishnu B. Karkee",
  "zrrs": [{"zone": "Zone VII", "name": "Rtr. Rajay Bajracharya",
            "club": "Rotaract Club of Sukedhara"}],
  "documents": [{"title": "Vision, Mission, and Goals",
                 "url": "https://rotaract3292.org/assets/docs/…pdf"}],
  "vision": {"text": "…", "goals": ["…"], "source_pdf": "…"}
}
```

Only public fields are stored (name, role, club, zone) — no emails or
private contact details, no downloaded photos (the org chart shows names).
`zrrs` carries zone labels parsed from roles like
`Zonal Rotaract Representative (ZRR), Zone VII`.

### 2. Parser — `sync/sync_district_info.py`

- Fetches the district homepage, `leaders.html`, `resources.html` with
  urllib (public, no login; UA from `district_auth.UA`).
- The Vision/Mission/Goals PDF is discovered **by link title** on the
  resources page, never by the year-stamped filename, so next year's file is
  found automatically. Text via `pypdf` (added to `sync/requirements.txt`).
- `ry` is parsed from the homepage theme heading (`Rotaract Theme YYYY-YY`);
  a fallback is the `RY YYYY-YY` token in the vision PDF link.
- Goals: pure `parse_goals(text)` heuristics (numbered/bulleted lines,
  "Goal" markers); `vision.text` always keeps the extracted text so the page
  can fall back to prose.
- **Guards (fully automatic must be safe):**
  - Write only when `theme.label` is non-empty, `drr` is found, and
    `len(leaders) >= 20`.
  - Within the same RY, a field that fails to parse never overwrites its
    previously non-empty value.
  - On an RY change, year-scoped fields (theme, leaders, drr…, goals) are
    replaced only by successful parses; failed ones are omitted so the page
    shows an explicit "not published yet" state instead of last year's data.
    `documents` carries over.
  - Any refusal leaves the existing JSON untouched and prints the reason.
- `--dry-run` prints the diff summary and writes nothing.

### 3. Page — `district-overview.html`

- Same visual layout and sections; the hardcoded blocks become render
  functions fed by the JSON (theme banner, RI president card, DRR/DG cards,
  leadership chain with current names, ZRR/RRC/ADRR cards, goals grid).
- Loads `district-info.json` (`cache: "no-cache"`) on start. If it fails or
  is absent, the current embedded snapshot stays rendered (fallback).
- **Budget switch:** the embedded RY 2026-27 budget renders only while
  `info.ry === "2026-27"`. For any newer year the budget charts are replaced
  by a "District Financial Documents" card listing the synced documents
  (Financial Guidelines, calendar, communication channel).
- ADRR/RRC zone coverage renders only if parsed from the Communication
  Channel PDF; otherwise cards show role + club only.
- Footer line: `Synced from rotaract3292.org on <date> · view source`,
  plus the existing copyright.

### 4. Workflow

`.github/workflows/district-sync.yml` gains one step after the club-profile
sync (`continue-on-error: true`):
`python3 sync_district_info.py`
and the commit step adds `../data/district-info.json`.

### 5. Documentation

`SYNC-README.md`: a new section for the district-info sync (source, guards,
JSON contract, budget rule).

## Files touched

| File | Change |
|---|---|
| `sync/sync_district_info.py` | new parser + guards + JSON writer |
| `sync/test_sync_district_info.py` | new unit tests (saved HTML fixtures, goal-text fixtures) |
| `sync/fixtures/district/*.html` | real saved pages (homepage, leaders, resources) |
| `sync/requirements.txt` | `pypdf` |
| `data/district-info.json` | generated, committed by the workflow |
| `district-overview.html` | render from JSON, budget switch, footer line |
| `.github/workflows/district-sync.yml` | new step + commit path |
| `SYNC-README.md` | policy documentation |

## Testing

`sync/test_sync_district_info.py` (pure functions + fixtures, no network):
theme/RY extraction from the saved homepage; leader card parsing and role
short codes from the saved `leaders.html`; DRR/DRR-E/IPDRR/DG extraction;
vision PDF link discovery by title; `parse_goals` on sample text; guard
refusals (empty theme, no DRR, <20 leaders); same-RY keep-last-good; RY
change drops unparsed year fields but carries documents; JSON writer only
writes on change.

Browser verification (1440px + 390px, 0 console errors): current-year JSON
→ theme, DRR name, Zone VII ZRR and goals render from data and the 2026-27
budget is visible; simulated next-year JSON (`ry: 2027-28`) → budget gone,
financial-documents card shown; invalid/missing JSON → embedded fallback
intact.

## Rollout, rollback, risks

- Push + watched `workflow_dispatch` for the first run; inspect the JSON
  diff before letting the nightly schedule own it.
- Rollback: git revert; the page's fallback keeps working without the JSON.
- Risk: the district site changes its HTML structure → parser refuses
  (guards) and the last good JSON keeps serving. The log line names the
  missing field; fixing the regexes is a small follow-up.
- Risk: the vision PDF is a scanned image without text → `vision.text` is
  empty; the page shows the PDF link instead (never stale text).

## Acceptance criteria

1. With no human action, a new district year's theme, DRR and committee on
   `rotaract3292.org` reach the page after the next nightly run + deploy.
2. A parser failure never blanks or corrupts the page (guards + fallback).
3. The 2026-27 budget shows this year and disappears for a newer year,
   replaced by the financial documents card.
4. No private data stored; no photos downloaded.
5. Sync unit tests pass; browser checks at desktop and phone widths pass
   with 0 console errors.
