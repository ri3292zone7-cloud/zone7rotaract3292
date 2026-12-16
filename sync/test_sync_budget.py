import os
import sys
import unittest
from datetime import datetime, timedelta, timezone

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import sync_district as sd


TODAY = datetime.now(timezone.utc).date().isoformat()
RECENT = (datetime.now(timezone.utc).date() - timedelta(days=5)).isoformat()


def state_with(month_bytes, day_bytes=None):
    # by default spread the month across ~30 days so only the month rule trips;
    # RECENT stays inside the 35-day pruning window
    day_bytes = month_bytes // 30 if day_bytes is None else day_bytes
    return {'media_log': [{'date': TODAY, 'bytes': day_bytes},
                          {'date': RECENT, 'bytes': month_bytes - day_bytes}]}


class GalleryCapTests(unittest.TestCase):
    def test_keeps_the_cover_and_the_first_gallery_photos(self):
        urls = ['cover', 'g1', 'g2', 'g3', 'g4', 'g5']
        self.assertEqual(sd.gallery_urls(urls, 4), ['g1', 'g2', 'g3', 'g4'])

    def test_short_galleries_are_untouched(self):
        self.assertEqual(sd.gallery_urls(['cover', 'g1'], 4), ['g1'])

    def test_cover_only_reports_have_no_gallery(self):
        self.assertEqual(sd.gallery_urls(['cover'], 4), [])


class WatermarkTests(unittest.TestCase):
    def test_clean_run_advances_to_newest(self):
        self.assertEqual(sd.next_watermark(100, [103, 102, 101], []), 103)

    def test_transient_failure_holds_below_the_lowest_failed_id(self):
        self.assertEqual(sd.next_watermark(100, [103, 102, 101], [102]), 101)

    def test_failure_never_moves_the_watermark_backwards(self):
        self.assertEqual(sd.next_watermark(105, [106], [102]), 105)

    def test_no_rows_keeps_the_watermark(self):
        self.assertEqual(sd.next_watermark(100, [], []), 100)


class BudgetLadderTests(unittest.TestCase):
    def test_quiet_month_stays_full(self):
        self.assertEqual(sd.budget_mode(state_with(10 * 1024 * 1024)), 'full')

    def test_busy_month_degrades(self):
        self.assertEqual(sd.budget_mode(state_with(100 * 1024 * 1024)), 'degraded')

    def test_very_busy_month_drops_to_covers(self):
        self.assertEqual(sd.budget_mode(state_with(150 * 1024 * 1024)), 'cover')

    def test_runaway_month_stops_media(self):
        self.assertEqual(sd.budget_mode(state_with(200 * 1024 * 1024)), 'none')

    def test_a_single_heavy_day_degrades(self):
        self.assertEqual(sd.budget_mode(state_with(6 * 1024 * 1024,
                                                   day_bytes=6 * 1024 * 1024)),
                         'degraded')


class RecheckTests(unittest.TestCase):
    def test_text_hash_ignores_media_and_timestamps(self):
        a = {"title": "T", "summary": "S", "cover": "x", "updated": 1}
        b = {"title": "T", "summary": "S", "cover": "y", "updated": 2}
        self.assertEqual(sd.text_hash(a), sd.text_hash(b))

    def test_text_hash_detects_edits(self):
        self.assertNotEqual(sd.text_hash({"title": "T", "summary": "S"}),
                            sd.text_hash({"title": "T", "summary": "S2"}))

    def test_fingerprint_records_capped_media_sources(self):
        fp = sd.fingerprint({"title": "T"}, ["c", "g1", "g2", "g3", "g4", "g5"])
        self.assertEqual(fp["c"], "c")
        self.assertEqual(fp["g"], ["g1", "g2", "g3", "g4"])

    def test_change_detection_separates_text_from_media(self):
        old = sd.fingerprint({"title": "T"}, ["c", "g1"])
        text = sd.fingerprint({"title": "T2"}, ["c", "g1"])
        media = sd.fingerprint({"title": "T"}, ["c2", "g1"])
        self.assertTrue(sd.text_changed(old, text))
        self.assertFalse(sd.media_changed(old, text))
        self.assertFalse(sd.text_changed(old, media))
        self.assertTrue(sd.media_changed(old, media))

    def test_current_ry_only(self):
        rows = [{"id": 5, "current_rota_year_id": "2026-27"},
                {"id": 4, "current_rota_year_id": "2025-26"},
                {"id": 3, "current_rota_year_id": "2026-27"}]
        self.assertEqual([r["id"] for r in sd.current_ry_only(rows, "2026-27")],
                         [5, 3])

    def test_prune_fingerprints_keeps_seen_and_caps(self):
        fps = {str(i): {"h": str(i)} for i in range(10)}
        kept = sd.prune_fingerprints(fps, keep={"1", "2", "9"}, cap=2)
        self.assertEqual(sorted(kept), ["2", "9"])


if __name__ == '__main__':
    unittest.main()
