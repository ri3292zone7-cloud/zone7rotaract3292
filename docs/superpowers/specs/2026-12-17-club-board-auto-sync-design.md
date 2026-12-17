# Design: portal-derived club boards + auto-regenerated members directory

**Date:** 2026-12-17
**Status:** approved design (pending spec review)
**Repo:** zone7rotaract3292 (live site `zone7rotaract3292.vercel.app`)

## Problem

Club presidents and boards change every Rotary year, but the website does not
follow. Club pages render `club_profiles.board` from Supabase, and the nightly
district sync (`sync/sync_clubs.py`, GitHub Action `district-sync.yml`, 21:00
NPT) merges portal data *fill-missing-only* (policy agreed 2026-12-14): once a
board exists, names, roles and photos are never replaced. A new president on
the district portal therefore never reaches the site unless a club admin
re-edits the board by hand. Separately, `/members` and the club-page roster
strips read `data/members-zone7.json`, a static snapshot from October 2026.

## Decisions (made with the site owner, 2026-12-17)

1. **The district portal wins.** When the portal's roster disagrees with the
   stored board, the nightly sync replaces it. Clubs maintain one record —
   the portal — and the website follows.
2. **Scope covers both surfaces**: the public board on club pages *and* the
   `/members` directory JSON, refreshed by the same nightly run.
3. **The Club Admin board editor stays editable**, with a visible warning that
   portal-synced offices will overwrite edits nightly. Manual entries for
   people not on the portal roster are kept.
4. **Approach A — derive the board from the synced member roster.** The sync
   already refreshes `club_profiles.members` nightly from the portal
   `membersList` (name, designation, photo, status). The board becomes a view
   of that roster instead of a second, separately matched payload.

## Design

### 1. Board derivation (`sync/sync_clubs.py`)

New pure function `derive_board(existing_board, portal_members)` returning
`(board, changes[])`, used by `merge_profile` in place of the current
board branch. Vision/goals keep their fill-missing-only policy; only the
board policy changes.

**Officers** are portal members (`normalize_members` output) who are
`Active` and hold a real designation:

- Excluded plain designations: blank, `Club Member`, `N/A`, `Member`,
  `General Member` (the existing `PLAIN_MEMBER` set).
- Excluded honorary non-offices: `Past President`, `Club Advisor`,
  `Charter Member`. `Immediate Past President` / `IPP` stays — it is a
  sitting board post. `Charter President` stays (a new club's president).
- Any *new* designation the portal introduces later flows in automatically
  (the rule is "not plain and not honorary", not an allow-list).

**Per-person resolution** uses the existing fuzzy matcher
(`find_portal_person` / `person_matches`):

- Same person on the portal → portal name, role and photo win. If the portal
  photo is blank, the existing board photo for that person is kept.
- Existing entry whose person is **not on the portal roster at all** →
  manual extra, kept verbatim after the officers, in its current order.
- Existing entry whose person is on the roster but no longer an officer →
  dropped (they are now a plain member; they remain in the admin roster).
- Fully empty entries (blank name) are dropped, as in `complete_board`.

**Ordering** (club.html features index 0 with the crown):
President / Charter President first, then President-Elect / Vice President,
Secretary / Joint Secretary, Treasurer / Joint Treasurer, IPP, then remaining
roles A–Z (role, then name). Manual extras follow in existing order.

**Guards** — derivation returns the existing board unchanged (with a report
line) when:

- the portal member fetch for the club is empty, or
- it yields zero officers while a board already exists.

A portal outage or partial response can therefore never blank a board.

**Photo sequencing** (no double downloads): in the existing final loop,
`rehost_board_photos` rehosts `members` first, then remaps each board
officer's photo by person to the rehosted `members/` storage URL. Manual
extras still carrying portal-hosted photos rehost to `board/` as today.
First derived run makes old `board/` officer objects orphaned (~4 MB zone
wide; harmless, cleanup out of scope).

`--complete-boards` and `--rehost-only` one-off modes are unchanged.

### 2. Members directory regeneration

Same nightly run, after rehosting, a pure builder
`build_members_directory(final_rows, directory)` produces the entries for
`data/members-zone7.json` from each club's `members`:

- Fields only: `name`, `club`, `club_slug`, `role`, `photo`, `joined`,
  `join_year`. Never email/phone/blood group/profession (those stay
  admin-only in `club_profiles.members`).
- `club` = `RAC <name minus "Rotaract Club of ">` to match the legacy file's
  display format (e.g. `RAC Tripureswor`).
- Active members only (all 184 currently synced members are Active).
- `photo` is published only when it is a rehosted storage URL; portal-hosted
  URLs are blanked (initials fallback already exists in the consumers).
- `join_year` parsed from `joined` by 4-digit year regex; key omitted when
  unparsable (consumers already guard it).
- Sorted by `club_slug`, then name; written atomically (temp + replace),
  `indent=1` like the legacy file. Written only when the zone-wide member
  fetch returned at least one member; `--dry-run` never writes.
- Written after successful upserts; a write failure is reported but does not
  fail the sync (next night retries). The one-off modes do not regenerate it.

Workflow: the commit step in `.github/workflows/district-sync.yml` adds
`../data/members-zone7.json` next to `district-sync-state.json`.

**Consumers** currently prefix `"/" + photo`, which breaks absolute storage
URLs. Three one-line fixes, absolute-aware (`http(s)://` passed through,
otherwise `/`-prefixed):

- `members.html` (member card photo)
- `members-roster.js` (roster strip photo)
- `club.html` members grid photo

Additionally, club.html's board card renders the initials span *under* the
photo with `onerror="this.remove()"` on the img, so a dead photo degrades to
initials instead of a blank card. Demo pages (Liberty, Kathmandu Height,
Sankhu, Sukedhara, New Road City) read `club_profiles.board` live via
`useLiveProfile` and pick up derived boards with no change; their static
fallback arrays stay as offline fallbacks.

### 3. Club Admin warning (`admin.html`)

A small static note above the board editor (`#boardList`, Club Members view):

> Officers sync nightly from the district portal — portal names, roles and
> photos win. Entries for people not on the portal roster are kept.

The editor remains fully functional; `saveClubProfile` is unchanged.

### 4. Documentation

`SYNC-README.md`: replace the fill-missing board policy with the
portal-derived description, and note the `members-zone7.json` regeneration +
commit. The module docstring in `sync_clubs.py` gets the same policy update.

## Files touched

| File | Change |
|---|---|
| `sync/sync_clubs.py` | `derive_board`, photo remap in `rehost_board_photos`, `build_members_directory`, main-flow write |
| `sync/test_sync_clubs.py` | derivation + directory tests; merge expectations updated |
| `.github/workflows/district-sync.yml` | commit regenerated JSON |
| `members.html`, `members-roster.js`, `club.html` | absolute-URL photos; board initials fallback |
| `admin.html` | board editor sync note |
| `SYNC-README.md` | policy documentation |

## Testing

New/extended cases in `sync/test_sync_clubs.py` (pure functions, no network):

- President replaced by a different portal person; same person promoted
  (Secretary → President) follows the portal role.
- Officer demoted to plain member on the portal drops off the board.
- Manual extra (person absent from roster) kept after officers.
- Honorary designations excluded; IPP and Charter President kept.
- Portal blank photo keeps existing photo; portal photo wins when both set.
- Ordering: President first; Secretary before Treasurer.
- Guards: empty members → unchanged; members but zero officers → unchanged.
- Fuzzy name match still resolves the same person.
- Directory builder: no private fields leak; portal photo blanked, storage
  URL kept; `join_year` parsed/omitted; `RAC …` label; sort order.

Verification sequence: sync test suites green → local `--dry-run` if the
portal session is alive (else watched `workflow_dispatch` run) → first real
run's per-club report lines reviewed → live checks at 1440px and ~390px:
a club page board matches the portal (spot-check president + photo),
`/members` count matches the synced roster, demo page board updates, admin
note visible, 0 console errors.

## Rollout, rollback, risks

- Rollout is one push (auto-deploy) + one manual workflow_dispatch run so
  the first derivation is watched, not discovered next morning.
- Rollback: git revert. Boards are recomputed nightly, so after a revert the
  last derived board persists as the stored board (fill-missing resumes);
  `members-zone7.json` reverts with the commit.
- Risk: a drastic portal rename defeats fuzzy matching → the person appears
  as a new officer while their manual entry is kept as an extra. Mitigated
  by the existing tolerant matcher; worst case is a visible duplicate a club
  admin can delete (and the nightly sync then keeps it deleted only if the
  name is absent from the roster).
- Risk: portal designations left stale by clubs (e.g. last year's president
  still marked President) now propagate faithfully. That is the chosen
  single-source-of-truth trade-off; the fix belongs on the portal.

## Acceptance criteria

1. Changing a designation/photo on the portal changes the club page board
   (and demo pages) after the next nightly run, with no website edits.
2. A failed/empty portal fetch never alters or blanks a board.
3. Manual board entries for non-roster people survive nightly syncs.
4. `/members` and roster strips reflect the current roster after the run;
   no private fields in the JSON; no portal-hosted photo URLs published.
5. Club Admin shows the sync note above the board editor.
6. All sync tests pass; live pages verified at desktop and phone widths with
   0 console errors.
