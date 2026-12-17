"""Unit tests for sync_clubs' fill-missing-only merge policy."""
import hashlib
import unittest

import sync_clubs as sc


def portal(**kw):
    base = {"portal_id": 1, "name": "Rotaract Club of Sankhu", "zone": "Zone VII",
            "vision": "", "goals": [], "bod": []}
    base.update(kw)
    return base


class DirectoryTests(unittest.TestCase):
    def test_parses_nine_clubs(self):
        d = sc.load_directory()
        self.assertEqual(len(d), 9)
        self.assertEqual(d["sankhu"], "Rotaract Club of Sankhu")

    def test_slug_matching(self):
        d = sc.load_directory()
        self.assertEqual(sc.slug_for_portal_name("RAC New Road City Kathmandu", d), "newroadcity")
        self.assertEqual(sc.slug_for_portal_name("Rotaract Club of Kathmandu Height", d), "kathmanduheight")
        self.assertEqual(sc.slug_for_portal_name("RAC Sukedhara", d), "sukedhara")
        self.assertIsNone(sc.slug_for_portal_name("Rotaract Club of Nowhere", d))


class MergeTests(unittest.TestCase):
    def test_new_row_created_from_portal(self):
        p = portal(vision="To serve",
                   goals=[{"t": "G1", "s": "inprogress"}],
                   members=[{"name": "Asha", "role": "President", "photo": "http://x/a.jpg", "status": "Active"}])
        row, changes = sc.merge_profile(None, p, "sankhu")
        self.assertIsNotNone(row)
        self.assertEqual(row["vision"], "To serve")
        self.assertEqual(len(row["board"]), 1)
        self.assertTrue(any("board" in c for c in changes))

    def test_board_follows_portal_vision_goals_kept(self):
        existing = {"board": [{"name": "Asha", "role": "President", "photo": "team/asha.jpg"}],
                    "about": "Website about", "vision": "Website vision",
                    "goals": [{"t": "Mine", "s": "completed"}]}
        p = portal(vision="Portal vision",
                   goals=[{"t": "Theirs", "s": "inprogress"}],
                   members=[{"name": "Asha", "role": "Secretary", "photo": "http://portal/new.jpg", "status": "Active"}])
        row, changes = sc.merge_profile(existing, p, "sankhu")
        self.assertIsNotNone(row)  # board changed -> row written
        self.assertEqual(row["vision"], "Website vision")            # never overwritten
        self.assertEqual(row["goals"], [{"t": "Mine", "s": "completed"}])
        self.assertEqual(row["about"], "Website about")
        self.assertEqual(row["board"][0]["role"], "Secretary")       # portal wins
        self.assertEqual(row["board"][0]["photo"], "http://portal/new.jpg")

    def test_fills_blanks_only(self):
        existing = {"board": [], "about": "", "vision": "", "goals": []}
        p = portal(vision="V", goals=[{"t": "G", "s": "inprogress"}],
                   members=[{"name": "B", "role": "Secretary", "photo": "", "status": "Active"}])
        row, changes = sc.merge_profile(existing, p, "sankhu")
        self.assertIsNotNone(row)
        self.assertEqual(row["vision"], "V")
        self.assertEqual(len(row["board"]), 1)

    def test_photo_fill_by_normalized_name(self):
        existing = {"board": [{"name": "rtr. Asha  Sharma", "role": "President", "photo": ""}],
                    "about": "x", "vision": "y", "goals": [{"t": "g", "s": "inprogress"}]}
        p = portal(members=[{"name": "Asha Sharma", "role": "Secretary", "photo": "http://p/a.jpg", "status": "Active"}])
        row, changes = sc.merge_profile(existing, p, "sankhu")
        self.assertIsNotNone(row)
        self.assertEqual(row["board"][0]["photo"], "http://p/a.jpg")
        self.assertEqual(row["board"][0]["name"], "Asha Sharma")     # portal spelling
        self.assertEqual(row["board"][0]["role"], "Secretary")       # role follows portal

    def test_existing_photo_kept_when_portal_blank(self):
        member = {"name": "Asha", "role": "President", "photo": "", "status": "Active"}
        existing = {"board": [{"name": "Asha", "role": "President", "photo": "team/a.jpg"}],
                    "about": "x", "vision": "y", "goals": [{"t": "g", "s": "inprogress"}],
                    "members": [member]}
        p = portal(members=[{"name": "Asha", "role": "President", "photo": "", "status": "Active"}])
        row, _ = sc.merge_profile(existing, p, "sankhu")
        self.assertIsNone(row)  # identical board -> nothing to write


PROFILE_FIXTURE = """
<html><body>
<div>Club Vision: Literate Sankhu Total Goals 3 In Progress 2 Completed 0 Canceled 1</div>
<div class="kt-list-timeline__items">
  <div class="kt-list-timeline__item">
    <span class="kt-list-timeline__badge"></span>
    <span class="kt-list-timeline__text font-weight-light">Support Literacy mission
      <span class="kt-badge kt-badge--info kt-badge--inline">IN PROGRESS 0%</span></span>
  </div>
  <div class="kt-list-timeline__item">
    <span class="kt-list-timeline__badge"></span>
    <span class="kt-list-timeline__text font-weight-light">Old goal
      <span class="kt-badge kt-badge--danger kt-badge--inline">CANCELED</span></span>
  </div>
  <div class="kt-list-timeline__item">
    <span class="kt-list-timeline__badge"></span>
    <span class="kt-list-timeline__text font-weight-light">Done thing
      <span class="kt-badge kt-badge--success kt-badge--inline">COMPLETED 100%</span></span>
  </div>
</div>
</body></html>
"""


class ParseTests(unittest.TestCase):
    def test_parse_profile_html(self):
        got = sc.parse_profile_html(PROFILE_FIXTURE)
        self.assertEqual(got["vision"], "Literate Sankhu")
        self.assertEqual(got["goals"], [
            {"t": "Support Literacy mission", "s": "inprogress"},
            {"t": "Old goal", "s": "canceled"},
            {"t": "Done thing", "s": "completed"},
        ])

    def test_normalize_bod_filters_plain_members_and_disabled(self):
        rows = [
            {"name": "Rtr. Asha", "designation": "President", "profile_image": "http://x/a.jpg", "status": "Enabled"},
            {"name": "Rtr. Ben", "designation": "Club Member", "profile_image": "", "status": "Enabled"},
            {"name": "Rtr. Cid", "designation": "Secretary", "profile_image": "", "status": "Disabled"},
            {"name": "Rtr. Dee", "designation": "", "profile_image": "", "status": "Enabled"},
            {"name": "Rtr. Eve", "designation": "N/A", "profile_image": "", "status": "Enabled"},
        ]
        got = sc.normalize_bod(rows)
        self.assertEqual(got, [{"name": "Rtr. Asha", "role": "President", "photo": "http://x/a.jpg"}])

    def test_zone_exactness(self):
        self.assertTrue(sc.is_zone7("Zone VII"))
        self.assertTrue(sc.is_zone7("Zone 7"))
        self.assertTrue(sc.is_zone7(7))
        self.assertFalse(sc.is_zone7("Zone VIII"))
        self.assertFalse(sc.is_zone7("Zone XIII"))
        self.assertIsNone(sc.is_zone7(""))
        self.assertIsNone(sc.is_zone7(None))


class BuildUpdatesTests(unittest.TestCase):
    def test_skips_other_zones_and_reports_unmatched(self):
        directory = sc.load_directory()
        rows = [
            {"id": 1, "name": "RAC Sankhu", "zone": "Zone VII"},
            {"id": 2, "name": "Rotaract Club of Elsewhere", "zone": "Zone I"},
            {"id": 3, "name": "Rotaract Club of Nowhere", "zone": "Zone VII"},
        ]
        updates, report = sc.build_updates(
            rows, {}, directory,
            profile_fetcher=lambda _id: {"vision": "V7", "goals": []},
            members_by_slug={},
        )
        self.assertEqual([u["club_slug"] for u in updates], ["sankhu"])
        self.assertTrue(any("UNMATCHED" in r for r in report))

    def test_old_duplicate_cannot_shadow_real_club(self):
        directory = sc.load_directory()
        rows = [
            {"id": 42, "name": "RAC Baneshwor (OLD)", "zone": "Zone VII"},
            {"id": 170, "name": "RAC Baneshwor", "zone": "Zone VII"},
        ]
        seen = []

        def fake_profile(pid):
            seen.append(pid)
            return {"vision": f"Vision-{pid}", "goals": []}

        updates, report = sc.build_updates(rows, {}, directory, fake_profile, {})
        self.assertEqual([u["club_slug"] for u in updates], ["baneshwor"])
        self.assertEqual(updates[0]["vision"], "Vision-170")  # exact match won
        self.assertTrue(any("duplicate" in r for r in report))


class RehostTests(unittest.TestCase):
    def test_rehost_replaces_portal_urls_only(self):
        uploaded = {}

        def fake_fetch(url):
            return b"imgbytes", "image/jpeg"

        def fake_upload(path, data, ctype):
            uploaded[path] = data

        h = hashlib.sha1(b"imgbytes").hexdigest()[:8]
        row = {"club_slug": "sankhu", "board": [
            {"name": "Rtr. Asha Sharma", "role": "President",
             "photo": "https://my.rotaract3292.org/storage/profile_images/x.jpg"},
            {"name": "Ben", "role": "Secretary", "photo": "team/ben.jpg"},
            {"name": "Cid", "role": "Treasurer", "photo": ""},
        ]}
        new_row, n = sc.rehost_board_photos(row, None, _fetch=fake_fetch,
                                            _upload=fake_upload, _exists=lambda p: False)
        self.assertEqual(n, 1)
        self.assertTrue(new_row["board"][0]["photo"].startswith(
            f"https://pdlolyghlgztjrpxwytl.supabase.co/storage/v1/object/public/project-images/board/sankhu-ashasharma-{h}.jpg"))
        self.assertEqual(new_row["board"][1]["photo"], "team/ben.jpg")
        self.assertEqual(new_row["board"][2]["photo"], "")
        self.assertEqual(list(uploaded), [f"board/sankhu-ashasharma-{h}.jpg"])

    def test_existing_object_is_reused_not_reuploaded(self):
        uploaded = []
        row = {"club_slug": "sankhu", "members": [
            {"name": "Rtr. X Y", "photo": "https://my.rotaract3292.org/a.jpg"}]}
        new_row, n = sc.rehost_board_photos(
            row, None,
            _fetch=lambda u: (b"imgbytes", "image/jpeg"),
            _upload=lambda p, d, c: uploaded.append(p),
            _exists=lambda p: True)
        self.assertEqual(n, 1)
        self.assertEqual(uploaded, [])
        self.assertIn("members/sankhu-xy-", new_row["members"][0]["photo"])

    def test_portal_host_detection(self):
        self.assertTrue(sc.is_portal_photo("https://my.rotaract3292.org/storage/x.jpg"))
        self.assertFalse(sc.is_portal_photo("https://pdlolyghlgztjrpxwytl.supabase.co/storage/v1/object/public/project-images/board/x.jpg"))
        self.assertFalse(sc.is_portal_photo("team/x.jpg"))

    def test_board_officer_reuses_member_storage_url(self):
        row = {"club_slug": "sankhu",
               "board": [{"name": "Asha Sharma", "role": "President", "photo": "https://my.rotaract3292.org/a.jpg"},
                         {"name": "Extra Person", "role": "Mentor", "photo": "https://my.rotaract3292.org/e.jpg"}],
               "members": [{"name": "Asha Sharma", "photo": "https://my.rotaract3292.org/a.jpg"}]}
        fetched = []
        def fake_fetch(u):
            fetched.append(u); return b"imgbytes", "image/jpeg"
        new_row, n = sc.rehost_board_photos(row, None, _fetch=fake_fetch,
                                            _upload=lambda p, d, c: None, _exists=lambda p: False)
        member_url = new_row["members"][0]["photo"]
        self.assertIn("/members/sankhu-ashasharma-", member_url)
        self.assertEqual(new_row["board"][0]["photo"], member_url)   # reused, not re-downloaded
        self.assertIn("/board/sankhu-extraperson-", new_row["board"][1]["photo"])
        self.assertEqual(fetched.count("https://my.rotaract3292.org/a.jpg"), 1)    # downloaded once

    def test_ambiguous_fuzzy_names_do_not_swap_photos(self):
        row = {"club_slug": "kathmanduheight",
               "board": [{"name": "Rtr. Oshan Shrestha", "role": "President Elect",
                          "photo": "https://my.rotaract3292.org/o.jpg"}],
               "members": [{"name": "Rtr. Joshan Shrestha", "photo": "https://my.rotaract3292.org/j.jpg"},
                           {"name": "Rtr. Oshan Shrestha", "photo": "https://my.rotaract3292.org/o.jpg"}]}
        new_row, n = sc.rehost_board_photos(
            row, None, _fetch=lambda u: (u.encode(), "image/jpeg"),
            _upload=lambda p, d, c: None, _exists=lambda p: False)
        # own face (Oshan's member URL), never Joshan's first-match URL
        self.assertEqual(new_row["board"][0]["photo"], new_row["members"][1]["photo"])

    def test_failed_download_keeps_portal_url(self):
        row = {"club_slug": "sankhu", "board": [],
               "members": [{"name": "Asha", "photo": "https://my.rotaract3292.org/a.jpg"}]}
        def boom(u): raise OSError("503")
        new_row, n = sc.rehost_board_photos(row, None, _fetch=boom,
                                            _upload=lambda p, d, c: None, _exists=lambda p: False)
        self.assertEqual(new_row["members"][0]["photo"], "https://my.rotaract3292.org/a.jpg")


class CompleteBoardTests(unittest.TestCase):
    def test_appends_missing_and_fills_blanks(self):
        existing = {"board": [
            {"name": "Rtr. Prez", "role": "President", "photo": "team/prez.jpg"},
            {"name": "Rtr. NoRole", "role": "", "photo": ""},
        ]}
        bod = [
            {"name": "Prez", "role": "President", "photo": "http://p/prez.jpg"},
            {"name": "NoRole", "role": "Secretary", "photo": "http://p/norole.jpg"},
            {"name": "New VP", "role": "Vice President", "photo": "http://p/vp.jpg"},
            {"name": "Old Prez", "role": "Past President", "photo": ""},
            {"name": "Advisor A", "role": "Club Advisor", "photo": ""},
        ]
        board, changes, notes = sc.complete_board(existing, bod)
        self.assertEqual(board[0]["photo"], "team/prez.jpg")       # untouched
        self.assertEqual(board[1]["role"], "Secretary")            # blank filled
        self.assertEqual(board[1]["photo"], "http://p/norole.jpg") # photo filled
        self.assertEqual(board[2]["name"], "New VP")               # appended
        self.assertEqual(len(board), 3)                            # advisor/PP excluded
        self.assertTrue(any("skipped" in c for c in notes))

    def test_noop_when_complete(self):
        existing = {"board": [{"name": "A", "role": "President", "photo": "x.jpg"}]}
        bod = [{"name": "A", "role": "President", "photo": "http://p/a.jpg"}]
        board, changes, notes = sc.complete_board(existing, bod)
        self.assertEqual(changes, [])
        self.assertEqual(board[0]["photo"], "x.jpg")

    def test_name_variants_do_not_duplicate(self):
        existing = {"board": [
            {"name": "Manoj Khati Chhetri", "role": "President", "photo": "team/m.jpg"},
            {"name": "", "role": "", "photo": ""},
        ]}
        bod = [
            {"name": "Rtr. Manoj Khati", "role": "President", "photo": "http://p/m.jpg"},
            {"name": "Rtr. Hemant Rawal", "role": "Public Image Chair", "photo": ""},
        ]
        board, changes, notes = sc.complete_board(existing, bod)
        names = [b["name"] for b in board]
        self.assertEqual(names, ["Manoj Khati Chhetri", "Rtr. Hemant Rawal"])
        self.assertTrue(any("empty" in c for c in changes))


class MemberNormalizeTests(unittest.TestCase):
    def test_normalize_members_maps_full_bio_fields(self):
        rows = [
            {"id": 1, "name": "Rtr. Rajay Bajracharya", "designation": "Past President",
             "profile_image": "http://my.rotaract3292.org/a.jpg", "status": "Enabled",
             "club": "RAC Sukedhara", "zone": "Zone VII",
             "district_id": "RTR12804", "blood_group": "O (+ve)",
             "profession": "Architect", "email": "rajay2bajracharya@x.com",
             "phone": "9861283557", "join_date": "2015-06-10"},
            {"id": 2, "name": "Rtr. Sejeena Pradhan", "designation": "Service Project Chair",
             "profile_image": "", "status": "Enabled", "club": "RAC Sukedhara",
             "memberId": "RTR22216", "bloodGroup": "O (+ve)",
             "occupation": "Engineer", "email_address": "p@x.com",
             "mobile_no": "9843137097"},
        ]
        got = sc.normalize_members(rows)
        self.assertEqual([g["name"] for g in got],
                         ["Rtr. Rajay Bajracharya", "Rtr. Sejeena Pradhan"])
        first = got[0]
        self.assertEqual(first["district_id"], "RTR12804")
        self.assertEqual(first["role"], "Past President")
        self.assertEqual(first["blood_group"], "O (+ve)")
        self.assertEqual(first["profession"], "Architect")
        self.assertEqual(first["email"], "rajay2bajracharya@x.com")
        self.assertEqual(first["phone"], "9861283557")
        self.assertEqual(first["status"], "Active")
        self.assertEqual(first["zone"], "Zone VII")
        self.assertEqual(first["club"], "RAC Sukedhara")
        self.assertEqual(first["joined"], "2015-06-10")
        second = got[1]
        self.assertEqual(second["district_id"], "RTR22216")
        self.assertEqual(second["blood_group"], "O (+ve)")
        self.assertEqual(second["profession"], "Engineer")
        self.assertEqual(second["email"], "p@x.com")
        self.assertEqual(second["phone"], "9843137097")

    def test_normalize_members_heuristic_keys_and_dedupe(self):
        rows = [
            {"name": "Rtr. X", "designation": "President", "District ID": "RTR1",
             "Blood Group": "B (+ve)", "E-mail": "x@x.com", "Contact No": "9800",
             "Profession ": "Teacher"},
            {"name": "Rtr. X", "designation": "President", "district_id": "RTR1"},
            {"name": "", "designation": "Member"},
        ]
        got = sc.normalize_members(rows)
        self.assertEqual(len(got), 1)
        self.assertEqual(got[0]["district_id"], "RTR1")
        self.assertEqual(got[0]["blood_group"], "B (+ve)")
        self.assertEqual(got[0]["email"], "x@x.com")
        self.assertEqual(got[0]["phone"], "9800")
        self.assertEqual(got[0]["profession"], "Teacher")

    def test_normalize_members_disabled_status_kept(self):
        got = sc.normalize_members([{"name": "Rtr. Off", "designation": "Member",
                                      "status": "Disabled"}])
        self.assertEqual(got[0]["status"], "Disabled")


class MembersMergeTests(unittest.TestCase):
    def test_members_are_refreshed_from_portal(self):
        existing = {"club_slug": "sankhu", "board": [], "about": "", "vision": "",
                    "goals": [], "members": [{"name": "Old", "email": "o@x"}]}
        p = portal(members=[{"name": "New", "email": "n@x"}])
        row, changes = sc.merge_profile(existing, p, "sankhu")
        self.assertIsNotNone(row)
        self.assertEqual([m["name"] for m in row["members"]], ["New"])

    def test_members_kept_when_portal_has_none(self):
        existing = {"club_slug": "sankhu", "board": [], "about": "", "vision": "",
                    "goals": [], "members": [{"name": "Old"}]}
        row, changes = sc.merge_profile(existing, portal(members=[]), "sankhu")
        self.assertIsNone(row)  # nothing changed
        self.assertEqual(existing["members"], [{"name": "Old"}])

    def test_new_profile_gets_members(self):
        row, changes = sc.merge_profile(None, portal(members=[{"name": "New"}]), "sankhu")
        self.assertEqual(row["members"], [{"name": "New"}])

    def test_rehost_member_photos(self):
        def fake_fetch(url):
            return b"imgbytes", "image/jpeg"

        uploaded = {}

        def fake_upload(path, data, ctype):
            uploaded[path] = data

        h = hashlib.sha1(b"imgbytes").hexdigest()[:8]
        row = {"club_slug": "sankhu", "board": [], "members": [
            {"name": "Rtr. X Y", "photo": "https://my.rotaract3292.org/storage/profile_images/x.jpg"},
            {"name": "Rtr. Z", "photo": "members/z.jpg"},
        ]}
        new_row, n = sc.rehost_board_photos(row, None, _fetch=fake_fetch,
                                            _upload=fake_upload, _exists=lambda p: False)
        self.assertEqual(n, 1)
        self.assertTrue(new_row["members"][0]["photo"].startswith(
            f"https://pdlolyghlgztjrpxwytl.supabase.co/storage/v1/object/public/project-images/members/sankhu-xy-{h}.jpg"))
        self.assertEqual(new_row["members"][1]["photo"], "members/z.jpg")
        self.assertEqual(list(uploaded), [f"members/sankhu-xy-{h}.jpg"])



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


class MembersDirectoryTests(unittest.TestCase):
    def rows(self):
        return {"sankhu": {"members": [
            {"name": "Bina", "role": "President", "status": "Active",
             "photo": "https://pdlolyghlgztjrpxwytl.supabase.co/storage/v1/object/public/project-images/members/sankhu-bina-ab12.jpg",
             "joined": "15th Sep, 2013", "email": "b@x.com", "blood_group": "O+"},
            {"name": "Asha", "role": "N/A", "status": "Active",
             "photo": "https://my.rotaract3292.org/img/a.jpg", "joined": "someday"},
            {"name": "Gone", "role": "Secretary", "status": "Inactive", "photo": "", "joined": ""},
        ]}}

    def test_privacy_fields_and_photo_rules(self):
        out = sc.build_members_directory(self.rows(), {"sankhu": "Rotaract Club of Sankhu"})
        self.assertEqual([e["name"] for e in out], ["Asha", "Bina"])  # sorted, Active only
        bina = out[1]
        self.assertNotIn("email", bina); self.assertNotIn("blood_group", bina)
        self.assertTrue(bina["photo"].startswith("https://"))
        self.assertEqual(bina["club"], "RAC Sankhu")
        self.assertEqual(bina["club_slug"], "sankhu")
        self.assertEqual(bina["join_year"], 2013)
        self.assertEqual(out[0]["photo"], "")       # portal URL never published
        self.assertNotIn("join_year", out[0])       # unparsable -> omitted

    def test_join_dates_carried_forward_when_portal_lacks_them(self):
        rows = {"sankhu": {"members": [
            {"name": "Bina", "role": "President", "status": "Active", "photo": "", "joined": ""}]}}
        previous = [{"name": "Bina", "club_slug": "sankhu",
                     "joined": "15th Sep, 2013", "join_year": 2013}]
        out = sc.build_members_directory(rows, {"sankhu": "Rotaract Club of Sankhu"},
                                         previous=previous)
        self.assertEqual(out[0]["joined"], "15th Sep, 2013")
        self.assertEqual(out[0]["join_year"], 2013)


if __name__ == "__main__":
    unittest.main()
