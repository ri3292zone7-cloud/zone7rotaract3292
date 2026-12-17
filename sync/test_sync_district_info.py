"""Unit tests for the district-info sync parsers and guards."""
import json
import os
import tempfile
import unittest

import sync_district_info as sdi

FIXTURES = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fixtures", "district")


def fixture(name):
    with open(os.path.join(FIXTURES, name), encoding="utf-8") as f:
        return f.read()


class ParseTests(unittest.TestCase):
    def setUp(self):
        self.home = fixture("home.html")
        self.leaders = fixture("leaders.html")
        self.resources = fixture("resources.html")

    def test_ry_and_theme(self):
        self.assertEqual(sdi.parse_ry(self.home), "2026-27")
        th = sdi.parse_theme(self.home)
        self.assertEqual(th["label"], "Integrity | Vision | Leadership")
        self.assertEqual(th["ri_president"], "Olayinka Hakeem Babalola")
        self.assertIn("showing up", th["quote"])

    def test_ry_falls_back_to_any_ry_token(self):
        self.assertEqual(sdi.parse_ry('<a href="x RY 2025-26.pdf">V</a>'), "2025-26")
        self.assertEqual(sdi.parse_ry("<p>RY 2024&ndash;25</p>"), "2024-25")

    def test_leaders_parse_and_roles(self):
        ls = sdi.parse_leaders(self.leaders)
        self.assertGreaterEqual(len(ls), 20)
        for l in ls:
            self.assertTrue(l["name"] and l["role"])
        self.assertEqual(sdi.pick_leader(ls, "DRR"), "PHF Rtr. Prakash Sharma Gaire")
        self.assertEqual(sdi.pick_leader(ls, "IPDRR"), "Rtr. Dinesh Gaire")
        self.assertEqual(sdi.pick_leader(ls, "DRRE"), "Rtr. Gaurav Subedi")

    def test_duplicate_roles_keep_all_and_pick_first(self):
        ls = sdi.parse_leaders(self.leaders)
        adrrs = [l for l in ls if l["short"] == "ADRR"]
        self.assertGreaterEqual(len(adrrs), 2)  # 5 ADRRs in the 2026-27 team
        self.assertEqual(sdi.pick_leader(ls, "ADRR"), adrrs[0]["name"])

    def test_zrrs_by_zone(self):
        z = sdi.parse_zrrs(sdi.parse_leaders(self.leaders))
        self.assertIn("Zone VII", [x["zone"] for x in z])
        self.assertEqual([x["name"] for x in z if x["zone"] == "Zone VII"],
                         ["Rtr. Rajay Bajracharya"])

    def test_documents_and_vision_pdf(self):
        docs = sdi.parse_resources(self.resources)
        url = sdi.vision_pdf_url(docs)
        self.assertTrue(url and url.endswith(".pdf"))
        self.assertIn("Vision", " ".join(d["title"] for d in docs))
        self.assertIn("Financial Guidelines", " ".join(d["title"] for d in docs))

    def test_parse_goals(self):
        self.assertEqual(sdi.parse_goals("1. First goal\n2. Second goal\nnoise"),
                         ["First goal", "Second goal"])
        # The district vision PDF titles goals as "N Goal N: Title"
        pdf_text = ("1 Goal 1: Strengthen Transparency & Accountability\nK E Y  P O I N T S\n1\n2\n"
                    "2 Goal 2: Adopt Club-Centric Governance\n3 Goal 3: Simplify Systems & Reporting")
        self.assertEqual(sdi.parse_goals(pdf_text),
                         ["Strengthen Transparency & Accountability", "Adopt Club-Centric Governance",
                          "Simplify Systems & Reporting"])

    def test_quote_url_encodes_spaces_without_double_encoding(self):
        self.assertEqual(sdi.quote_url("https://x.org/a b.pdf"), "https://x.org/a%20b.pdf")
        self.assertEqual(sdi.quote_url("https://x.org/a%20b.pdf"), "https://x.org/a%20b.pdf")


class BuildTests(unittest.TestCase):
    def pages(self):
        return {"home": '<h2 class="theme-title">Rotaract Theme 2026-27</h2>'
                        '<span class="theme-pillar">Integrity</span>',
                "leaders": '<h3 class="card-title h6 mb-1">Rtr. A Sharma</h3>'
                           '<p class="card-subtitle small text-muted mb-2">District Rotaract Representative (DRR)</p>',
                "resources": ""}

    def test_guards_refuse_bad_fetch(self):
        info, changes = sdi.build_info({"home": "", "leaders": "", "resources": ""}, "", None)
        self.assertIsNone(info)
        self.assertTrue(any("refused" in c.lower() or "no " in c.lower() for c in changes))

    def test_ry_change_drops_unparsed_fields_but_carries_documents(self):
        previous = {"ry": "2026-27", "goals": ["old"], "documents": [{"title": "D", "url": "u"}]}
        pages = self.pages()
        pages["leaders"] = (
            '<h3 class="card-title h6 mb-1">Rtr. New Drr</h3>'
            '<p class="card-subtitle small text-muted mb-2">District Rotaract Representative (DRR)</p>'
            + "".join(f'<h3 class="card-title h6 mb-1">Rtr. P{i}</h3>'
                      f'<p class="card-subtitle small text-muted mb-2">Member (M)</p>' for i in range(20)))
        pages["home"] = ('<h2 class="theme-title">Rotaract Theme 2027-28</h2>'
                         '<span class="theme-pillar">New Theme</span>')
        info, changes = sdi.build_info(pages, "", previous)
        self.assertIsNotNone(info)
        self.assertEqual(info["ry"], "2027-28")
        self.assertEqual(info["documents"], previous["documents"])
        self.assertNotIn("vision", info)  # no stale goals from last year
        self.assertTrue(any("vision" in c for c in changes))

    def test_same_ry_keeps_last_good(self):
        previous = {"ry": "2026-27", "theme": {"label": "Old"}, "documents": []}
        pages = self.pages()
        pages["home"] = "<p>RY 2026-27</p>"  # RY still known; theme block failed to parse
        pages["leaders"] = (
            '<h3 class="card-title h6 mb-1">Rtr. A</h3>'
            '<p class="card-subtitle small text-muted mb-2">District Rotaract Representative (DRR)</p>'
            + "".join(f'<h3 class="card-title h6 mb-1">Rtr. P{i}</h3>'
                      f'<p class="card-subtitle small text-muted mb-2">Member (M)</p>' for i in range(20)))
        info, changes = sdi.build_info(pages, "", previous)
        self.assertEqual(info["theme"]["label"], "Old")

    def test_writer_only_writes_on_change(self):
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "district-info.json")
            info = {"ry": "2026-27", "theme": {"label": "T"}}
            self.assertTrue(sdi.write_info(info, path))
            self.assertFalse(sdi.write_info(dict(info), path))  # identical -> no write
            with open(path, encoding="utf-8") as f:
                self.assertEqual(json.load(f)["ry"], "2026-27")


if __name__ == "__main__":
    unittest.main()
