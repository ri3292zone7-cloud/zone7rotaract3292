import importlib.util
import io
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


class DryRunTests(unittest.TestCase):
    def test_dry_run_estimates_savings_without_checkpointing_or_uploading(self):
        with tempfile.TemporaryDirectory() as working_dir:
            old_cwd = os.getcwd()
            os.chdir(working_dir)
            try:
                projects = [{
                    'id': 1,
                    'cover': recompress_storage.URL_PFX + 'covers/a.jpg',
                    'gallery': [],
                }]
                with (
                    patch.object(recompress_storage, 'rest_projects',
                                 return_value=projects),
                    patch.object(recompress_storage, 'fetch',
                                 return_value=b'x' * 100_000),
                    patch.object(recompress_storage, 'shrink_jpeg',
                                 return_value=b'y' * 50_000),
                    patch.object(recompress_storage, 'upload') as upload,
                    patch.object(recompress_storage.time, 'sleep'),
                    patch.object(recompress_storage.sys, 'argv',
                                 ['recompress_storage.py', '--dry-run']),
                ):
                    with redirect_stdout(io.StringIO()):
                        recompress_storage.main()

                self.assertFalse(os.path.exists(recompress_storage.MAP))
                upload.assert_not_called()
            finally:
                os.chdir(old_cwd)


if __name__ == '__main__':
    unittest.main()
