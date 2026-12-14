import os
import re
import threading
import unittest
import urllib.error
import urllib.parse
import urllib.request
from http.server import ThreadingHTTPServer

from serve import EXACT_REWRITES, ROOT, Zone7Handler


def title_of(html):
    match = re.search(r"(?is)<title[^>]*>(.*?)</title>", html)
    return match.group(1).strip() if match else ""


class LocalRewriteTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), Zone7Handler)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.base_url = f"http://127.0.0.1:{cls.server.server_port}"

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join(timeout=5)

    def fetch(self, path):
        url = self.base_url + path
        try:
            with urllib.request.urlopen(url, timeout=5) as response:
                return response.geturl(), response.status, response.read().decode("utf-8", "replace")
        except urllib.error.HTTPError as error:
            return url, error.code, error.read().decode("utf-8", "replace")

    def test_tutorial_chapter_clean_url_serves_its_page(self):
        _, status, body = self.fetch("/tutorials/leadership")
        self.assertEqual(status, 200)
        self.assertIn("Leadership &amp; Officer Transition", title_of(body))

    def test_guide_deep_link_opens_guides_page_without_redirect(self):
        final_url, status, body = self.fetch("/guides/s1?from=learn")
        self.assertEqual(status, 200)
        self.assertEqual(urllib.parse.urlparse(final_url).path, "/guides/s1")
        self.assertEqual(urllib.parse.urlparse(final_url).query, "from=learn")
        self.assertIn("Rotaract Resources", title_of(body))

    def test_club_alias_serves_the_club_template(self):
        _, status, body = self.fetch("/balkumari")
        self.assertEqual(status, 200)
        self.assertEqual(title_of(body), "Club | Zone 7 Rotaract 3292")

    def test_custom_club_url_serves_its_own_page_not_the_template(self):
        # club.html redirects custom clubs (sukedhara, liberty, ...) to /slug;
        # if /slug served club.html again the browser would loop forever.
        _, status, body = self.fetch("/sukedhara")
        self.assertEqual(status, 200)
        self.assertIn("Sukedhara", title_of(body))
        self.assertNotEqual(title_of(body), "Club | Zone 7 Rotaract 3292")

    def test_tripureswor_alias_serves_its_neo_page(self):
        _, status, body = self.fetch("/tripureswor")
        self.assertEqual(status, 200)
        self.assertIn("Tripureswor", title_of(body))

    def test_every_static_vercel_rewrite_opens_locally(self):
        failures = []
        for source, destination in EXACT_REWRITES.items():
            target = urllib.parse.unquote(destination.split("?", 1)[0])
            if target.startswith("/api/") or target == "/404.html":
                continue
            on_disk = os.path.join(ROOT, target.lstrip("/"))
            if not os.path.isfile(on_disk):
                failures.append(f"{source} -> {target} (file missing)")
                continue
            _, status, _ = self.fetch(source)
            if status != 200:
                failures.append(f"{source} -> {target} (HTTP {status})")
        self.assertEqual(failures, [])

    def test_blocked_path_rewrite_returns_404(self):
        _, status, body = self.fetch("/DRR%20Visit%20RY%2023-24/anything")
        self.assertEqual(status, 404)
        self.assertIn("404", body)


if __name__ == "__main__":
    unittest.main()
