import importlib.util
import io
import json
import os
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from unittest.mock import patch


MODULE_PATH = os.path.join(os.path.dirname(__file__), 'recompress_storage.py')
sys.path.insert(0, os.path.dirname(MODULE_PATH))
SPEC = importlib.util.spec_from_file_location('recompress_storage', MODULE_PATH)
recompress_storage = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(recompress_storage)


def project(pid, cover=None, gallery=None):
    return {'id': pid, 'cover': cover, 'gallery': gallery or []}


class DryRunTests(unittest.TestCase):
    def test_dry_run_measures_without_uploading_or_checkpointing(self):
        with tempfile.TemporaryDirectory() as tmp:
            map_path = os.path.join(tmp, 'map.json')
            projects = [project(1, gallery=[recompress_storage.URL_PFX + 'gallery/a-1.jpg'])]
            with (
                patch.object(recompress_storage, 'rest_projects',
                             return_value=projects),
                patch.object(recompress_storage, 'fetch',
                             return_value=b'x' * 100_000),
                patch.object(recompress_storage, 'shrink_jpeg',
                             return_value=b'y' * 50_000),
                patch.object(recompress_storage, 'upload') as upload,
                patch.object(recompress_storage.time, 'sleep'),
            ):
                out = io.StringIO()
                with redirect_stdout(out):
                    code = recompress_storage.main(['--dry-run', '--map', map_path])

            self.assertEqual(code, 0)
            self.assertFalse(os.path.exists(map_path))
            upload.assert_not_called()
            self.assertIn('saved=', out.getvalue())
            self.assertIn('images=1', out.getvalue())


class ProtectionTests(unittest.TestCase):
    def test_covers_are_reported_as_protected_not_processed(self):
        pfx = recompress_storage.URL_PFX
        projects = [project(1, pfx + 'covers/a.jpg', [pfx + 'gallery/a-1.jpg'])]
        with (
            patch.object(recompress_storage, 'rest_projects', return_value=projects),
            patch.object(recompress_storage, 'fetch', return_value=b'x' * 100_000),
            patch.object(recompress_storage, 'shrink_jpeg', return_value=b'y' * 50_000),
            patch.object(recompress_storage, 'upload'),
            patch.object(recompress_storage.time, 'sleep'),
        ):
            out = io.StringIO()
            with redirect_stdout(out):
                with tempfile.TemporaryDirectory() as tmp:
                    recompress_storage.main(
                        ['--dry-run', '--map', os.path.join(tmp, 'map.json')])
            summary = out.getvalue()
            self.assertIn('images=1', summary)
            self.assertIn('protected=1', summary)

    def test_the_landing_page_covers_never_enter_the_run(self):
        pfx = recompress_storage.URL_PFX
        projects = [project(1, pfx + 'covers/a.jpg', [pfx + 'gallery/a-1.jpg'])]
        args = recompress_storage.parse_args([])
        protect = tuple(p.strip() for p in args.protect.split(',') if p.strip())
        pairs = recompress_storage.targets(projects)
        todo = [(k, p) for k, p in pairs
                if not recompress_storage.is_protected(p, protect)]
        self.assertEqual(todo, [('gallery', 'gallery/a-1.jpg')])

    def test_an_empty_protect_list_includes_covers(self):
        args = recompress_storage.parse_args(['--protect', ''])
        protect = tuple(p.strip() for p in args.protect.split(',') if p.strip())
        self.assertEqual(protect, ())
        self.assertFalse(recompress_storage.is_protected('covers/a.jpg', protect))


class ApiTests(unittest.TestCase):
    def test_a_quota_402_is_reported_not_crashed(self):
        with (
            patch.object(recompress_storage, 'rest_projects',
                         side_effect=recompress_storage.Restricted('over quota')),
            redirect_stdout(io.StringIO()),
        ):
            self.assertEqual(recompress_storage.main([]), 3)

    def test_only_urls_from_our_bucket_count_and_repeats_are_dropped(self):
        pfx = recompress_storage.URL_PFX
        projects = [
            project(1, pfx + 'covers/a.jpg', [pfx + 'gallery/a-1.jpg',
                                              'https://example.com/x.jpg']),
            project(2, pfx + 'covers/a.jpg', [pfx + 'gallery/a-1.jpg']),
        ]
        self.assertEqual(
            recompress_storage.targets(projects),
            [('cover', 'covers/a.jpg'), ('gallery', 'gallery/a-1.jpg')])

    def test_only_flag_filters_one_folder(self):
        pfx = recompress_storage.URL_PFX
        projects = [project(1, pfx + 'covers/a.jpg', [pfx + 'gallery/a-1.jpg'])]
        self.assertEqual(recompress_storage.targets(projects, only='gallery'),
                         [('gallery', 'gallery/a-1.jpg')])


class CheckpointTests(unittest.TestCase):
    def test_settings_change_starts_a_fresh_pass(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, 'map.json')
            with open(path, 'w', encoding='utf-8') as fh:
                json.dump({'settings': {'cover_width': 1280}, 'items': {'a': '1'}}, fh)
            with redirect_stdout(io.StringIO()):
                items = recompress_storage.load_map(path, {'cover_width': 1024})
            self.assertEqual(items, {})

    def test_same_settings_resume(self):
        settings = {'cover_width': 1024}
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, 'map.json')
            recompress_storage.save_map(path, settings, {'a': '1->2'})
            self.assertEqual(recompress_storage.load_map(path, settings), {'a': '1->2'})

    def test_an_old_flat_checkpoint_is_ignored(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, 'map.json')
            with open(path, 'w', encoding='utf-8') as fh:
                json.dump({'cover:covers/a.jpg': '1->2'}, fh)
            with redirect_stdout(io.StringIO()):
                self.assertEqual(recompress_storage.load_map(path, {}), {})


if __name__ == '__main__':
    unittest.main()
