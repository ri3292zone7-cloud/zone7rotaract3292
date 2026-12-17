# District Info Auto-Sync Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the District Overview page follow the official district site (theme, RI president, DRR and team, vision/goals) automatically every year, with the 2026-27 budget shown only for 2026-27 and district financial documents replacing it afterwards.

**Architecture:** A new `sync/sync_district_info.py` in the existing nightly workflow fetches `rotaract3292.org` pages + the Vision/Mission/Goals PDF, safely builds `data/district-info.json` (guards keep the last good data), and commits it. `district-overview.html` renders its existing layout from that JSON at runtime with the current hardcoded content as fallback.

**Tech Stack:** Python 3.12 stdlib (urllib, html.parser/re, json, unittest), optional `pypdf` for PDF text, GitHub Actions, vanilla JS/HTML/Chart.js.

**Spec:** `docs/superpowers/specs/2026-12-17-district-info-autosync-design.md`

## Global Constraints

- Fully automatic: no yearly human step; the district site is the source of truth for theme/team/vision/goals.
- Budget: embedded RY 2026-27 numbers render only when the synced `ry` is `2026-27`; newer year → "District Financial Documents" card.
- Guards: write only when theme non-empty, DRR found, `len(leaders) >= 20`; same-RY keeps last good per field; RY change drops unparsed year fields but carries `documents`.
- Public data only: name, role, club, zone. No emails, no photos, no private details.
- The PDF is discovered by link title, never by a year-stamped filename.
- No DB changes; no new page routes; page stays noindex and admin-embedded.

## Review Focus

1. District site unreachable mid-run → JSON untouched, page keeps rendering the fallback.
2. District restructures `leaders.html` → guard refuses (empty DRR or <20 leaders), last good data survives.
3. New year where the vision PDF is a scan (no text) → goals block shows the PDF link, never last year's goals.
2. RY token missing on the homepage → `ry` falls back to the `RY YYYY-YY` token in the vision PDF link.
5. Two leaders share a role (e.g. two DFC) → DRR/DG picks the first, lists keep both; no crash.

---

### Task 0: Save real fixtures

**Files:**
- Create: `sync/fixtures/district/home.html`, `leaders.html`, `resources.html`

- [ ] **Step 1: Download raw pages** (public, no login): `Invoke-WebRequest https://rotaract3292.org/ -OutFile sync/fixtures/district/home.html` and the same for `/leaders.html`, `/resources.html`.
- [ ] **Step 2: Verify sizes** are plausible (home > 40 KB, leaders > 20 KB, resources > 20 KB).
- [ ] **Step 3: Commit** the fixtures.

### Task 1: Parsing pure functions (TDD)

**Files:**
- Create: `sync/sync_district_info.py`
- Test: `sync/test_sync_district_info.py`
- Uses: the Task 0 fixtures.

**Interfaces (Produces):**
- `parse_ry(html) -> str|None` (`"2026-27"` from `Rotaract Theme 2026-27` or `RY 2026-27`)
- `parse_theme(html) -> dict|None` → `{"label","ri_president","quote"}` (empty strings when a sub-part is absent)
- `role_short(role) -> str` (parenthesized abbreviation wins, e.g. `(DS)`; else keyword map: `President of the DRR family: "DRR"`, `Immediate Past`→`IPDRR`, `Elect`→`DRRE`)
- `parse_leaders(html) -> list[dict]` (`name`, `role`, `short`, `club`)
- `pick_leader(leaders, short) -> str|None`
- `parse_zrrs(leaders) -> list[dict]` (`zone`, `name`, `club`)
- `parse_resources(html) -> list[dict]` (`title`, `url`)
- `vision_pdf_url(documents) -> str|None` (title contains `vision`, case-insensitive)
- `parse_goals(text) -> list[str]`

- [ ] **Step 1: Write failing tests** against the fixtures, e.g.:

```python
class ParseTests(unittest.TestCase):
    def setUp(self):
        fx = os.path.join(os.path.dirname(__file__), "fixtures", "district")
        self.home = open(os.path.join(fx, "home.html"), encoding="utf-8").read()
        self.leaders = open(os.path.join(fx, "leaders.html"), encoding="utf-8").read()
        self.resources = open(os.path.join(fx, "resources.html"), encoding="utf-8").read()

    def test_ry_and_theme(self):
        self.assertEqual(sdi.parse_ry(self.home), "2026-27")
        th = sdi.parse_theme(self.home)
        self.assertEqual(th["label"], "Integrity | Vision | Leadership")
        self.assertEqual(th["ri_president"], "Olayinka Hakeem Babalola")

    def test_leaders_parse_and_roles(self):
        ls = sdi.parse_leaders(self.leaders)
        self.assertGreaterEqual(len(ls), 20)
        self.assertEqual(sdi.pick_leader(ls, "DRR"), "Rtr. Prakash Sharma Gaire")
        self.assertEqual(sdi.pick_leader(ls, "IPDRR"), "Rtr. Dinesh Gaire")
        self.assertEqual(sdi.pick_leader(ls, "DRRE"), "Rtr. Gaurav Subedi")
        z = sdi.parse_zrrs(ls)
        self.assertIn("Zone VII", [x["zone"] for x in z])
        self.assertEqual([x["name"] for x in z if x["zone"] == "Zone VII"], ["Rtr. Rajay Bajracharya"])

    def test_ry_falls_back_to_any_ry_token(self):
        self.assertEqual(sdi.parse_ry('<a href="x RY 2025-26.pdf">V</a>'), "2025-26")

    def test_duplicate_roles_keep_all_and_pick_first(self):
        ls = sdi.parse_leaders(self.leaders)
        dfcs = [l for l in ls if l["short"] == "DFC"]
        self.assertGreaterEqual(len(dfcs), 2)          # all kept
        self.assertEqual(sdi.pick_leader(ls, "DFC"), dfcs[0]["name"])  # deterministic first

    def test_documents_and_goals(self):
        docs = sdi.parse_resources(self.resources)
        url = sdi.vision_pdf_url(docs)
        self.assertTrue(url and url.endswith(".pdf"))
        self.assertIn("Vision", " ".join(d["title"] for d in docs))
        self.assertEqual(sdi.parse_goals("1. First goal\n2. Second goal\nnoise"), ["First goal", "Second goal"])
```

- [ ] **Step 2: Run to verify failure**: `python -m unittest test_sync_district_info -v` (cwd `sync/`) → module not defined.
- [ ] **Step 3: Implement** the functions in `sync/sync_district_info.py` (stdlib `re` + `html` unescape; leaders cards are `<img>, <h3>name</h3>, <p>role</p>, <p>club</p>` groups).
- [ ] **Step 4: Run tests** → PASS.
- [ ] **Step 5: Commit** `sync_district_info: parse district pages, leaders and documents`.

### Task 2: Safe build + writer + main (TDD)

**Files:**
- Modify: `sync/sync_district_info.py`
- Test: `sync/test_sync_district_info.py`

**Interfaces (Produces):**
- `build_info(pages: dict, vision_text: str, previous: dict|None) -> tuple[dict, list[str]]`
- `write_info(info: dict, path: str) -> bool` (atomic; returns True when written)
- `fetch_pages(base="https://rotaract3292.org") -> dict[str,str]`
- `fetch_pdf_text(url) -> str` (pypdf; returns "" when unavailable)
- `INFO_JSON_PATH` = `<repo>/data/district-info.json`

- [ ] **Step 1: Write failing tests**:

```python
class BuildTests(unittest.TestCase):
    def pages(self):  # minimal synthetic pages
        return {"home": '<h2>Rotaract Theme 2026-27</h2><p>Integrity | Vision | Leadership</p>',
                "leaders": '<h3>Rtr. A Sharma</h3><p>District Rotaract Representative (DRR)</p><p>RAC X</p>',
                "resources": ''}

    def test_guards_refuse_bad_fetch(self):
        info, changes = sdi.build_info({"home": "", "leaders": "", "resources": ""}, "", None)
        self.assertIsNone(info)  # nothing written

    def test_ry_change_drops_unparsed_fields_but_carries_documents(self):
        previous = {"ry": "2026-27", "goals": ["old"], "documents": [{"title": "D", "url": "u"}]}
        pages = self.pages()
        pages["leaders"] = "".join(f'<h3>Rtr. P{i}</h3><p>Member (M)</p><p>RAC X</p>' for i in range(21))
        pages["home"] = '<h2>Rotaract Theme 2027-28</h2><p>New Theme</p>'
        info, changes = sdi.build_info(pages, "", previous)
        self.assertEqual(info["ry"], "2027-28")
        self.assertEqual(info["documents"], previous["documents"])
        self.assertNotIn("goals", info)  # no stale goals from last year
        self.assertTrue(any("goals" in c for c in changes))

    def test_same_ry_keeps_last_good(self):
        previous = {"ry": "2026-27", "theme": {"label": "Old"}, "documents": []}
        pages = self.pages()
        pages["home"] = ""  # theme parse fails this run
        pages["leaders"] = '<h3>Rtr. A</h3><p>District Rotaract Representative (DRR)</p><p>RAC X</p>' + "".join(f'<h3>Rtr. P{i}</h3><p>Member (M)</p>' for i in range(20))
        info, changes = sdi.build_info(pages, "", previous)
        self.assertEqual(info["theme"]["label"], "Old")
```

- [ ] **Step 2: Run to verify failure.**
- [ ] **Step 3: Implement** `build_info` with the guard/keep rules from the spec, `write_info` (tmp + `os.replace`, skip identical), `fetch_pages`, `fetch_pdf_text` (import pypdf inside the function; return "" with a printed warning when missing/failed), and `main(argv)` supporting `--dry-run` (prints changes, writes nothing).
- [ ] **Step 4: Run the module's tests** → PASS.
- [ ] **Step 5: Commit** `sync_district_info: guarded JSON build and writer`.

### Task 3: Page renders from the JSON (budget switch, fallback, theme banner, ZRR list)

**Files:**
- Modify: `district-overview.html`

- [ ] **Step 1: Wrap the existing literals** (budget, goals, ADRR, RRC, chain) into `const SNAPSHOT = {...}` with the current RY 2026-27 values, and add `const BUDGET_RY = "2026-27"`.
- [ ] **Step 2: `renderAll(info)`**: set the hero eyebrow (`RY` from `info.ry`), render the theme banner (theme label + RI president) above the quote, budget sections only when `info.ry === BUDGET_RY` else a documents card (`#budgetDocs`), goals from `info.vision.goals` (fallback: "Goals not published yet" + PDF link), org chain names via `pick_leader` equivalents in JS, ADRR/RRC cards, new ZRR card list. Zone coverage labels on ADRR/RRC render only when zone assignments were parsed (Communication Channel PDF); otherwise the cards show role + club only — never a stale zone claim.
- [ ] **Step 3: Boot**: `fetch("district-info.json", {cache:"no-cache"})` → `renderAll(json)`; on any failure `renderAll(SNAPSHOT)`.
- [ ] **Step 4: Footer** gains `Synced from rotaract3292.org on <fetched_at date> · <a href source>view source</a>` when live data is used.
- [ ] **Step 5: Browser verification** (serve repo, puppeteer): with a real `district-info.json` (from Task 2 dry-run output) at 1440/390 → theme, DRR name, Zone VII ZRR, goals, budget visible, 0 console errors; with a copy rewritten to `ry: "2027-28"` → budget charts gone, documents card visible; with the file 404ing → fallback snapshot intact (theme quote and 2026-27 budget still render).
- [ ] **Step 6: Commit** `district-overview: render from synced district-info.json with budget switch`.

### Task 4: Workflow + documentation

**Files:**
- Modify: `.github/workflows/district-sync.yml`, `sync/requirements.txt`, `SYNC-README.md`

- [ ] **Step 1:** Add `pypdf` to `sync/requirements.txt`.
- [ ] **Step 2:** In `district-sync.yml`, after the club-profile step:

```yaml
      - name: Sync district info (theme, team, vision)
        continue-on-error: true
        run: python3 sync_district_info.py
```

  and the commit step's add line gains `../data/district-info.json`.
- [ ] **Step 3:** `SYNC-README.md`: new section for `sync_district_info.py` (public source, guards, JSON contract, budget rule).
- [ ] **Step 4: Commit** `district sync: nightly district-info step + docs`.

### Task 5: Verification + watched rollout

- [ ] **Step 1:** All sync suites: `python -m unittest test_sync_clubs test_sync_district_info test_sync_budget test_storage_admin test_recompress_storage` → PASS.
- [ ] **Step 2:** Local real run: `python sync/sync_district_info.py --dry-run` (the district site is public; no credentials needed). Confirm parsed theme/DRR/leaders count/goals and print the JSON summary.
- [ ] **Step 3:** Ask the user, then push + `gh workflow run district-sync.yml`; watch the run; confirm the bot commit contains `data/district-info.json`.
- [ ] **Step 4:** Live browser check: district overview embed shows the live theme/DRR/ZRR and the 2026-27 budget; the simulated next-year and 404 cases were already verified locally in Task 3.
- [ ] **Step 5:** Confirm `git status` clean and record results.
