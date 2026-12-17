# Portal-Derived Club Boards Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make every club's public board (president + BOD names, roles, photos) and the `/members` directory follow the district portal automatically on the existing nightly sync, with no per-year manual website edits.

**Architecture:** `sync/sync_clubs.py` gains a pure `derive_board(existing_board, portal_members)` that renders the board from the already-synced portal roster (officers only, manual extras kept), replaces the board branch of `merge_profile`, and a pure `build_members_directory` that regenerates `data/members-zone7.json` from the same rehosted roster each run. Photo rehosting is reordered (members first) so board officers reuse the same storage objects. Static consumers get absolute-URL photo handling; Club Admin gets a sync warning note.

**Tech Stack:** Python 3.12 stdlib only (`sync_clubs.py`, `unittest`), GitHub Actions (`district-sync.yml`), vanilla JS/HTML (`members.html`, `members-roster.js`, `club.html`, `admin.html`), Supabase `club_profiles`.

**Spec:** `docs/superpowers/specs/2026-12-17-club-board-auto-sync-design.md`

## Global Constraints

- The district portal wins for board name/role/photo; vision/goals keep the fill-missing-only policy unchanged.
- Officers = Active portal members whose designation is not plain (`PLAIN_MEMBER`: blank, `Club Member`, `Member`, `General Member`, `N/A`) and not honorary (`Past President`, `Club Advisor`, `Charter Member`). `Immediate Past President`/`IPP` and `Charter President` are officers.
- Manual extras (existing board entries whose person is absent from the portal roster) are kept verbatim after the officers; entries for people on the roster but no longer officers are dropped.
- Guards: empty portal member fetch, or zero derived officers while a board exists, leaves the board untouched.
- No private fields (`email`, `phone`, `blood_group`, `profession`, `district_id`) ever enter `data/members-zone7.json`; portal-hosted photo URLs are never published there (blank instead).
- `--dry-run` never writes the JSON and never upserts; `--complete-boards` and `--rehost-only` modes are unchanged.
- No new dependencies (stdlib only); no DB schema changes.

## Review Focus

1. Portal outage returns an empty member list for a club → board must be byte-identical afterwards (Task 1 guard test).
2. Portal returns members but every designation is plain/blank (zero officers) → existing board kept, not blanked (Task 1 guard test).
3. Drastic portal rename defeats fuzzy matching (`Asha Sharma` → `Asha Karki`) → old entry survives as a manual extra alongside the new officer; pinned so the duplicate behaviour is a known, visible outcome, not a surprise (Task 1 test).
4. Photo rehost download fails (portal 503) → board entry keeps the portal URL (existing failure policy) and the members JSON blanks it; club.html's new initials fallback covers the broken image (Task 3 test, Task 5 markup).
5. A brand-new designation appears on the portal (e.g. `Events Coordinator`) → included as an officer in the trailing A–Z bucket automatically (Task 1 test).

---

### Task 1: `derive_board` pure function

**Files:**
- Modify: `sync/sync_clubs.py` (after `complete_board`, ~line 367; new constants near `BOARD_EXCLUDE_DESIGNATIONS`, line 327)
- Test: `sync/test_sync_clubs.py` (new `DeriveBoardTests` class)

**Interfaces:**
- Consumes: `find_portal_person(name, people)` (existing, line 159), `PLAIN_MEMBER` (line 48), normalized member dicts from `normalize_members` (`name`, `role`, `photo`, `status`).
- Produces:
  - `BOARD_HONORARY_DESIGNATIONS = {"past president", "club advisor", "charter member"}`
  - `_board_role_rank(role: str) -> int` — 0 President/Charter President, 1 President-Elect/Vice President, 2 Secretary/Joint Secretary, 3 Treasurer/Joint Treasurer, 4 IPP/Immediate Past President, 5 other.
  - `derive_board(existing_board: list[dict], portal_members: list[dict]) -> tuple[list[dict], list[str]]`

- [ ] **Step 1: Write the failing tests**

```python
class DeriveBoardTests(unittest.TestCase):
    def member(self, name, role, photo="", status="Active"):
        return {"name": name, "role": role, "photo": photo, "status": status}

    def test_president_replaced_and_role_follows_portal(self):
        existing = [{"name": "Old Prez", "role": "President", "photo": "team/old.jpg"},
                    {"name": "Asha Sharma", "role": "Secretary", "photo": ""}]
        members = [self.member("New Prez", "President", "http://p/new.jpg"),
                   self.member("Asha Sharma", "President Elect", "http://p/asha.jpg")]
        board, _ = sc.derive_board(existing, members)
        self.assertEqual(board[0]["name"], "New Prez")          # president first
        self.assertEqual(board[1]["role"], "President Elect")   # portal role wins
        self.assertEqual(board[1]["photo"], "http://p/asha.jpg")

    def test_officer_demoted_to_plain_member_drops_off(self):
        existing = [{"name": "Asha Sharma", "role": "Secretary", "photo": "x.jpg"}]
        members = [self.member("Asha Sharma", "Club Member"),
                   self.member("Ben", "President")]
        board, _ = sc.derive_board(existing, members)
        self.assertEqual([b["name"] for b in board], ["Ben"])

    def test_manual_extra_kept_after_officers(self):
        existing = [{"name": "Mentor Person", "role": "Club Advisor", "photo": "team/m.jpg"}]
        members = [self.member("Ben", "President")]
        board, _ = sc.derive_board(existing, members)
        self.assertEqual(board[-1]["name"], "Mentor Person")

    def test_honorary_excluded_ipp_and_charter_president_kept(self):
        members = [self.member("A", "Past President"), self.member("B", "Club Advisor"),
                   self.member("C", "Charter Member"), self.member("D", "Immediate Past President"),
                   self.member("Ema", "Charter President")]
        board, _ = sc.derive_board([], members)
        names = [b["name"] for b in board]
        self.assertEqual(names[0], "Ema")
        self.assertIn("D", names)
        self.assertTrue({"A", "B", "C"}.isdisjoint(names))

    def test_blank_portal_photo_keeps_existing_photo(self):
        existing = [{"name": "rtr. Asha Sharma", "role": "Secretary", "photo": "team/asha.jpg"}]
        members = [self.member("Asha Sharma", "Secretary", photo="")]
        board, _ = sc.derive_board(existing, members)
        self.assertEqual(board[0]["photo"], "team/asha.jpg")

    def test_new_designation_included_and_sorted_last_bucket(self):
        members = [self.member("Zed", "Events Coordinator"), self.member("Ben", "President"),
                   self.member("Sue", "Treasurer")]
        board, _ = sc.derive_board([], members)
        self.assertEqual([b["name"] for b in board], ["Ben", "Sue", "Zed"])

    def test_empty_members_guard_keeps_board(self):
        existing = [{"name": "Asha", "role": "President", "photo": "x.jpg"}]
        board, changes = sc.derive_board(existing, [])
        self.assertEqual(board, existing)

    def test_zero_officers_guard_keeps_board(self):
        existing = [{"name": "Asha", "role": "President", "photo": "x.jpg"}]
        members = [self.member("Asha", "N/A"), self.member("Ben", "Club Member")]
        board, _ = sc.derive_board(existing, members)
        self.assertEqual(board, existing)

    def test_drastic_rename_treated_as_extra_plus_officer(self):
        existing = [{"name": "Asha Sharma", "role": "Secretary", "photo": "team/a.jpg"}]
        members = [self.member("Asha Karki", "Secretary")]
        board, _ = sc.derive_board(existing, members)
        self.assertEqual(len(board), 2)  # officer + kept manual extra (known outcome)
```

- [ ] **Step 2: Run tests to verify failure**

Run: `python -m unittest test_sync_clubs.DeriveBoardTests -v` (cwd `sync/`)
Expected: FAIL — `module 'sync_clubs' has no attribute 'derive_board'`

- [ ] **Step 3: Implement `derive_board` and `_board_role_rank`**

Rules the body must encode (spec §1): officers = `status == "Active"` (accept case-insensitive) and designation lower not in `PLAIN_MEMBER` and not in `BOARD_HONORARY_DESIGNATIONS`; empty `portal_members` or (zero officers and non-empty existing) → return `(existing_board, [<guard note>])`; same-person match via `find_portal_person` against officer list (portal name/role/photo win, existing photo kept only when portal photo blank); existing entries matched to *any* portal member are consumed, unmatched non-blank entries appended after officers in existing order; blank-name entries dropped; officers sorted by `(_board_role_rank(role), role.lower(), name.lower())`. Change strings must make the CI log readable (e.g. `"board: derived 9 officers, 1 manual kept, 1 dropped (Ben Rai)"`).

- [ ] **Step 4: Run tests to verify pass**

Run: `python -m unittest test_sync_clubs.DeriveBoardTests -v`
Expected: PASS (9 tests)

- [ ] **Step 5: Commit**

```bash
git add sync/sync_clubs.py sync/test_sync_clubs.py
git commit -m "sync_clubs: derive_board renders the board from the portal roster"
```

### Task 2: Wire `derive_board` into `merge_profile`

**Files:**
- Modify: `sync/sync_clubs.py` — `merge_profile` board branch (lines 415–430), module docstring (lines 1–21)
- Test: `sync/test_sync_clubs.py` — `MergeTests` (lines 29–99)

**Interfaces:**
- Consumes: `derive_board(existing_board, portal_members)` from Task 1; `portal["members"]` from `build_updates`.
- Produces: `merge_profile` unchanged signature; board in the returned row is the derived board; vision/goals/members-refresh behaviour identical to today.

- [ ] **Step 1: Update the failing expectations**

- `test_photo_fill_by_normalized_name` (line 60): role now *follows the portal* — change the assertion at line 67 from `"President"  # untouched` to the portal role, and assert the existing non-blank photo `"team/asha.jpg"`… note the fixture's existing photo is `""` there; keep the photo-fill assertion (portal photo now arrives via derivation).
- `test_never_overwrites_existing_fields` (line 40): its portal fixture has no officer for the existing President entry — assert the entry survives as a manual extra instead of the old untouched-board semantics.
- `test_photo_never_overwritten` (line 69): portal photo blank → existing photo kept (still true via derivation); keep, adjust comment.
- `test_fills_blanks_only` (line 51) and `test_new_row_created_from_portal` (line 30): unchanged expectations (empty board derives from portal officers).

Run first to confirm the new expectations fail against the old merge.

- [ ] **Step 2: Run tests to verify failure**

Run: `python -m unittest test_sync_clubs.MergeTests -v`
Expected: FAIL on the updated role/manual-extra assertions.

- [ ] **Step 3: Replace the board branch**

In `merge_profile`, the existing-row path (lines 415–430) becomes:

```python
row["board"], board_changes = derive_board(row["board"], portal_members)
changes.extend(board_changes)
```

Leave the `existing is None` path creating `board` from `portal["bod"]` — no: use `derive_board([], portal_members)` there too, so a new club's board is officers-only (drop the `changes.append(f"board: +{len(portal['bod'])} entries…")` line; `derive_board` reports its own change). Update the module docstring policy block: board is portal-derived nightly (with the guard/manual-extra rules in two lines); vision/goals/about stay fill-missing-only.

- [ ] **Step 4: Run the whole sync test module**

Run: `python -m unittest test_sync_clubs -v`
Expected: PASS (all classes; `CompleteBoardTests` untouched still pass).

- [ ] **Step 5: Commit**

```bash
git add sync/sync_clubs.py sync/test_sync_clubs.py
git commit -m "sync_clubs: merge_profile derives the board from the portal roster"
```

### Task 3: Rehost members first, remap board officer photos

**Files:**
- Modify: `sync/sync_clubs.py` — `rehost_board_photos` (lines 541–578)
- Test: `sync/test_sync_clubs.py` — `RehostTests` (lines 166–210)

**Interfaces:**
- Consumes: derived rows whose board officer photos are portal URLs (or blank/existing storage), members with portal URLs.
- Produces: `rehost_board_photos(row, opener, _fetch=None, _upload=None, _exists=None)` — signature and return `(new_row, total)` unchanged. Behaviour: members rehosted first (`members/` prefix); each board entry whose person matches a rehosted member gets that member's storage URL without a second download; remaining portal-hosted board photos (manual extras) rehost to `board/` as today; failed downloads keep the portal URL.

- [ ] **Step 1: Write the failing tests**

```python
def test_board_officer_reuses_member_storage_url(self):
    row = {"club_slug": "sankhu",
           "board": [{"name": "Asha Sharma", "role": "President", "photo": "http://portal/a.jpg"},
                     {"name": "Extra Person", "role": "Mentor", "photo": "http://portal/e.jpg"}],
           "members": [{"name": "Asha Sharma", "photo": "http://portal/a.jpg"}]}
    fetched = []
    def fake_fetch(u):
        fetched.append(u); return b"imgbytes", "image/jpeg"
    new_row, n = sc.rehost_board_photos(row, None, _fetch=fake_fetch,
                                        _upload=lambda p, d, c: None, _exists=lambda p: False)
    member_url = new_row["members"][0]["photo"]
    self.assertIn("/members/sankhu-ashasharma-", member_url)
    self.assertEqual(new_row["board"][0]["photo"], member_url)   # reused, not re-downloaded
    self.assertIn("/board/sankhu-extraperson-", new_row["board"][1]["photo"])
    self.assertEqual(fetched.count("http://portal/a.jpg"), 1)    # downloaded once

def test_failed_download_keeps_portal_url(self):
    row = {"club_slug": "sankhu", "board": [],
           "members": [{"name": "Asha", "photo": "http://portal/a.jpg"}]}
    def boom(u): raise OSError("503")
    new_row, n = sc.rehost_board_photos(row, None, _fetch=boom,
                                        _upload=lambda p, d, c: None, _exists=lambda p: False)
    self.assertEqual(new_row["members"][0]["photo"], "http://portal/a.jpg")
```

- [ ] **Step 2: Run tests to verify failure**

Run: `python -m unittest test_sync_clubs.RehostTests -v`
Expected: FAIL — board photo is a separate `board/` download (or fetched twice).

- [ ] **Step 3: Reorder `_rehost` inside `rehost_board_photos`**

Rehost `members` first (existing `_rehost` closure driven with `member_photo_path`), then for board entries: `p = find_portal_person(entry.name, new_row["members"])` — if `p` and `p["photo"]` is non-blank and not portal-hosted, copy it and skip download; otherwise fall through to the existing portal-download path with `board_photo_path`. Keep the `total` counting semantics (count actual uploads/replacements) so `--rehost-only` reporting stays sane.

- [ ] **Step 4: Run tests to verify pass**

Run: `python -m unittest test_sync_clubs.RehostTests test_sync_clubs.MergeTests -v`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add sync/sync_clubs.py sync/test_sync_clubs.py
git commit -m "sync_clubs: board officers reuse rehosted member photos"
```

### Task 4: Regenerate `data/members-zone7.json` nightly

**Files:**
- Modify: `sync/sync_clubs.py` — new `MEMBERS_JSON_PATH`, `build_members_directory`, `write_members_directory`; `main()` final loop (lines 791–815)
- Modify: `.github/workflows/district-sync.yml` — commit step `git add`
- Test: `sync/test_sync_clubs.py` — new `MembersDirectoryTests`

**Interfaces:**
- Consumes: rehosted final rows (`dict[slug, row]`, rows carry `members`), `directory` from `load_directory()`.
- Produces:
  - `MEMBERS_JSON_PATH` = `<repo>/data/members-zone7.json` (beside `DIRECTORY_JS`'s parent: `os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data", "members-zone7.json")`)
  - `build_members_directory(final_rows: dict, directory: dict) -> list[dict]`
  - `write_members_directory(entries: list[dict], path: str = MEMBERS_JSON_PATH) -> None` (atomic temp-file + `os.replace`, `json.dump(..., indent=1, ensure_ascii=False)`)

- [ ] **Step 1: Write the failing tests**

```python
class MembersDirectoryTests(unittest.TestCase):
    def rows(self):
        return {"sankhu": {"members": [
            {"name": "Bina", "role": "President", "status": "Active",
             "photo": "https://supabase.co/storage/v1/object/public/project-images/members/sankhu-bina-ab12.jpg",
             "joined": "15th Sep, 2013", "email": "b@x.com", "blood_group": "O+"},
            {"name": "Asha", "role": "N/A", "status": "Active",
             "photo": "http://portal/my.rotaract3292.org/img/a.jpg", "joined": "someday"},
            {"name": "Gone", "role": "Secretary", "status": "Inactive", "photo": "", "joined": ""},
        ]}}
    def test_privacy_fields_and_photo_rules(self):
        out = sc.build_members_directory(self.rows(), {"sankhu": "Rotaract Club of Sankhu"})
        self.assertEqual([e["name"] for e in out], ["Asha", "Bina"])  # sorted, Active only
        bina = out[1]
        self.assertNotIn("email", bina); self.assertNotIn("blood_group", bina)
        self.assertTrue(bina["photo"].startswith("https://"))
        self.assertEqual(bina["club"], "RAC Sankhu")
        self.assertEqual(bina["join_year"], 2013)
        self.assertEqual(out[0]["photo"], "")       # portal URL never published
        self.assertNotIn("join_year", out[0])       # unparsable -> omitted
```

- [ ] **Step 2: Run tests to verify failure**

Run: `python -m unittest test_sync_clubs.MembersDirectoryTests -v`
Expected: FAIL — `build_members_directory` not defined.

- [ ] **Step 3: Implement builder + writer; wire into `main()`**

Builder rules (spec §2): Active only (`status` case-insensitive `active`); keep `name`, `role` (or `"N/A"` when blank), `joined`; `club` = `"RAC " + directory[slug].removeprefix("Rotaract Club of ")`; `photo` kept only when non-blank and not `is_portal_photo(...)`; `join_year` = first `re.search(r"(?:19|20)\d{2}", joined)` as int, omitted if none; sort by `(club_slug, name.lower())`.

Main wiring: in the non-dry final loop, keep `rehosted_rows = {}` collecting each `new_row` by slug (changed or not). After the upsert loop, when `rehosted_rows` is non-empty and the built entries list is non-empty, call `write_members_directory(build_members_directory(rehosted_rows, directory))` inside a try/except that prints a warning (sync still exits 0). Dry-run path returns before any write.

- [ ] **Step 4: Workflow commit step**

In `.github/workflows/district-sync.yml`, change the commit step's add line to:

```bash
git add district-sync-state.json ../data/members-zone7.json
```

and the commit message to `District sync watermark + members directory $(date -u +%F)`.

- [ ] **Step 5: Run tests to verify pass**

Run: `python -m unittest test_sync_clubs -v`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add sync/sync_clubs.py sync/test_sync_clubs.py .github/workflows/district-sync.yml
git commit -m "sync_clubs: regenerate members-zone7.json nightly"
```

### Task 5: Consumer photo fixes (absolute URLs + board initials fallback)

**Files:**
- Modify: `members.html:109`, `members-roster.js:100`, `club.html:1243` (board card), `club.html:1341` (members grid)

**Interfaces:**
- Consumes: `members-zone7.json` entries whose `photo` may now be an absolute storage URL (`https://…supabase.co/…`) or `""`.
- Produces: all three consumers render absolute URLs as-is and legacy relative paths prefixed with `/`, as today.

- [ ] **Step 1: Patch the three photo expressions**

Each site currently builds `src="/"+photo`. Replace with an absolute-aware inline expression, e.g. in `members.html` / `club.html` templates:

```js
${m.photo ? `<img … src="${/^https?:\/\//.test(m.photo) ? esc(m.photo) : "/" + esc(m.photo)}" …>` : …}
```

and the equivalent ternary in `members-roster.js` line 100. (No `zone7MediaPath` dependency: `members.html`'s inline script runs before the deferred `zone7-data.js`.)

- [ ] **Step 2: Board card initials-under-photo in `club.html`**

In the board card template (line 1243), always render the initials span, then the img (when photo present) on top with `onerror="this.remove()"`, so a failed photo reveals initials. Keep the crown span logic identical.

- [ ] **Step 3: Marker verification**

Run: `grep -c 'onerror="this.remove()"' club.html members.html members-roster.js` (repo root) and `grep -n "https?" members.html members-roster.js | grep photo` equivalent checks.
Expected: board card in club.html carries the onerror; all three consumers contain the absolute-URL test; no remaining bare `"/" + esc(m.photo)` for member photos.

- [ ] **Step 4: Commit**

```bash
git add members.html members-roster.js club.html
git commit -m "pages: absolute storage URLs for member photos; board initials fallback"
```

### Task 6: Admin warning note + SYNC-README policy

**Files:**
- Modify: `admin.html` (above `#boardList`, line 1136), `SYNC-README.md` (club-profile sync section)

**Interfaces:**
- Consumes: nothing. Produces: static text only; no JS behaviour change.

- [ ] **Step 1: Add the note in `admin.html`**

Insert directly above `<div class="proj-list" id="boardList" …>` (inside the `cpEditor` panel, after the `<h3>`):

```html
<p class="cp-note" id="cpBoardSyncNote">Officers sync nightly from the district portal — portal names, roles and photos win. Entries for people not on the portal roster are kept.</p>
```

Use the existing `.cp-note` class (already used at line 1130) — no new CSS.

- [ ] **Step 2: Update `SYNC-README.md`**

In the club-profile sync section: replace the fill-missing board description with: board is derived nightly from the portal roster (officers only; honorary designations excluded; manual entries for non-roster people kept; empty/zero-officer fetches leave the board untouched), and note that the same run regenerates `data/members-zone7.json` (privacy-safe fields, storage photos only) which the workflow commits back.

- [ ] **Step 3: Marker verification**

Run: `grep -n "cpBoardSyncNote" admin.html` and `grep -n "derived nightly" SYNC-README.md`.
Expected: both found.

- [ ] **Step 4: Commit**

```bash
git add admin.html SYNC-README.md
git commit -m "Club Admin: board sync warning; SYNC-README policy update"
```

### Task 7: Full verification + watched first rollout

**Files:** none modified (verification only; fix-forward commits allowed if checks fail).

**Interfaces:**
- Consumes: Tasks 1–6. Produces: live confirmation against the acceptance criteria in the spec.

- [ ] **Step 1: Full sync test suites**

Run (cwd `sync/`): `python -m unittest test_sync_clubs test_sync_budget test_storage_admin test_recompress_storage -v`
Expected: PASS. (Adjust module list to what exists if a name differs; all must pass.)

- [ ] **Step 2: Local dry-run (if portal session alive; skip cleanly if not)**

Run (cwd repo root): `python sync/sync_clubs.py --dry-run`
Expected: per-club report lines including `board: derived …`; no DB writes, no JSON write (`git status` clean for `data/members-zone7.json`). If portal login fails locally, note it and rely on Step 3's watched run — do not block on it.

- [ ] **Step 3: Push + watched workflow run**

```bash
git push
gh workflow run district-sync.yml   # or Actions tab → District sync → Run workflow
```

Watch the run to completion; confirm the `Sync club profiles` step log shows per-club board lines and no guard trips on all 9 clubs.

- [ ] **Step 4: Live browser verification**

Serve the repo (existing preview server or `python -m http.server` in repo root) and check at 1440px and ~390px, light theme, 0 console errors:

- One club page (`/club?club=sankhu` or the site's club URL form): board president/photo matches the portal roster; crown on first card.
- `/members`: directory populated, count ≈ synced Active roster, photos render (absolute storage URLs), initials where photo blank.
- One demo page (Liberty): board section shows derived officers.
- Club Admin (Club Members → editor): `cpBoardSyncNote` visible above Board of Directors.

Screenshots at both widths for the club page; record the check results in the session log.

- [ ] **Step 5: Confirm the JSON commit landed**

Run: `git log --oneline -3` and inspect the bot commit `District sync watermark + members directory …` includes `data/members-zone7.json`.
Expected: present; `git status` clean.
