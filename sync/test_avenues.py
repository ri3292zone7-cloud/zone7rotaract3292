"""Tests for the canonical-avenue fix: sync mapping + backfill classify."""
import unittest

from backfill_avenues import (CANONICAL, build_plan, classify,
                              heuristic, patch_groups)
from map_district_to_zone7 import _avenue_of, to_project


class TestAvenueOf(unittest.TestCase):
    def test_detail_avenue_wins_over_category(self):
        p = {'avenue': 'Service Project', 'category': 'Blood Donation'}
        self.assertEqual(_avenue_of(p), 'Service Project')

    def test_list_avenue_fallback(self):
        p = {'avenue': None, 'category': 'Blood Donation',
             '_list': {'avenue': 'Service Project'}}
        self.assertEqual(_avenue_of(p), 'Service Project')

    def test_na_avenue_falls_back_to_category(self):
        p = {'avenue': 'N/A', 'category': 'Fellowship', '_list': {}}
        self.assertEqual(_avenue_of(p), 'Fellowship')

    def test_to_project_stores_avenue(self):
        parsed = {
            'id': 62281, '_slug': 'sukedhara', '_list': {},
            'avenue': 'Club Administration', 'category': 'District Event',
            'title': '1st PS Meet', 'start_date': None,
            'rotaractors': '5', 'rotarians': None, 'visitors': None,
            'details': '', 'objectives': [], 'reporter': 'X',
        }
        parsed['_list'] = {'start_date': '2026-12-08'}
        row = to_project(parsed, strict_ry=False)
        self.assertEqual(row['category'], 'Club Administration')


class TestClassify(unittest.TestCase):
    PORTAL = {'62281': 'Club Administration', '39090': 'Service Project'}
    CAT_MAP = {'Blood Donation': 'Service Project'}

    def test_already_canonical(self):
        row = {'id': 'x-1', 'title': 'T', 'category': 'Finance'}
        self.assertEqual(classify(row, self.PORTAL, self.CAT_MAP),
                         ('Finance', 'already-canonical'))

    def test_portal_exact_for_district_row(self):
        row = {'id': '1st-ps-meet-d3292-62281', 'title': '1st PS Meet',
               'category': 'District Event'}
        self.assertEqual(classify(row, self.PORTAL, self.CAT_MAP),
                         ('Club Administration', 'portal-exact'))

    def test_category_map_for_manual_row(self):
        row = {'id': 'manual-1', 'title': 'Blood Drive',
               'category': 'Blood Donation'}
        self.assertEqual(classify(row, self.PORTAL, self.CAT_MAP),
                         ('Service Project', 'category-map'))

    def test_heuristic_and_default(self):
        self.assertEqual(heuristic('Grant Writing Workshop', ''),
                         'Professional Development')
        self.assertEqual(heuristic('Beach Cleanup', 'Environment'),
                         'Service Project')


class TestBuildPlan(unittest.TestCase):
    def test_plan_only_changed_rows_and_groups(self):
        portal = {'62281': 'Club Administration',
                  '39090': 'Service Project'}
        rows = [
            {'id': 'a-d3292-62281', 'title': 'PS Meet',
             'category': 'District Event'},
            {'id': 'b-d3292-39090', 'title': 'Donation',
             'category': 'Donation'},
            {'id': 'c-manual', 'title': 'Blood Drive',
             'category': 'Donation'},
            {'id': 'd-manual', 'title': 'Funds', 'category': 'Finance'},
        ]
        plan, cat_map, stats, multi = build_plan(rows, portal)
        self.assertEqual(plan['a-d3292-62281'],
                         ('Club Administration', 'portal-exact'))
        self.assertEqual(plan['b-d3292-39090'],
                         ('Service Project', 'portal-exact'))
        # manual 'Donation' row takes the majority avenue for Donation
        self.assertEqual(cat_map['Donation'], 'Service Project')
        self.assertEqual(plan['c-manual'], ('Service Project',
                                            'category-map'))
        self.assertNotIn('d-manual', plan)
        self.assertEqual(stats['already-canonical'], 1)
        groups = patch_groups(plan, chunk=1)
        self.assertTrue(all(av in CANONICAL for av, _ in groups))
        self.assertEqual(sum(len(ids) for _, ids in groups), 3)


if __name__ == '__main__':
    unittest.main()
