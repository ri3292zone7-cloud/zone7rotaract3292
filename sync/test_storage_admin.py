import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import storage_admin


SLIM = """-- header
-- ---------------------------------------------------------------------------
-- CONFIG — the only two knobs
-- ---------------------------------------------------------------------------
drop table if exists z7_cfg;
create temp table z7_cfg as
select (750::bigint * 1024 * 1024) as target_bytes,   -- stop once the bucket is this small
       false                       as do_delete,      -- false = simulate only
       2024                        as protect_year;    -- projects dated >= this keep everything

-- body
"""


class ConfigureTests(unittest.TestCase):
    def test_apply_turns_the_switch_on_and_sets_the_knobs(self):
        out = storage_admin.configure(SLIM, do_delete=True,
                                      target_mb=800, protect_year=2025)

        self.assertIn('(800::bigint * 1024 * 1024) as target_bytes', out)
        self.assertIn('true', out)
        self.assertNotIn('false                       as do_delete', out)
        self.assertIn('2025', out)
        self.assertIn('-- body', out)

    def test_simulate_keeps_deletes_off(self):
        out = storage_admin.configure(SLIM, do_delete=False,
                                      target_mb=750, protect_year=2024)

        self.assertIn('false', out)
        self.assertIn('(750::bigint * 1024 * 1024) as target_bytes', out)

    def test_missing_config_block_is_an_error(self):
        with self.assertRaises(ValueError):
            storage_admin.configure('select 1;', do_delete=True,
                                    target_mb=750, protect_year=2024)


class RenderTests(unittest.TestCase):
    def test_renders_a_markdown_table(self):
        rows = [
            {'item': '1 · BUCKET TOTAL', 'files': 5813, 'size': '1.1 GB'},
            {'item': '2 · orphans', 'files': 12, 'size': '9.2 MB'},
        ]

        text = storage_admin.render(rows)

        self.assertIn('| item | files | size |', text)
        self.assertIn('| 1 · BUCKET TOTAL | 5813 | 1.1 GB |', text)
        self.assertIn('| 2 · orphans | 12 | 9.2 MB |', text)

    def test_renders_lists_and_empty_results(self):
        self.assertEqual(storage_admin.render([]), '_no rows returned_')
        self.assertIn('[{"a": 1}]', storage_admin.render([{'plan': [{'a': 1}]}]))


if __name__ == '__main__':
    unittest.main()
