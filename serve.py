"""Local preview server for the Zone 7 site.

Derives clean-URL rewrites from vercel.json so the local preview resolves
every public link exactly as production does. Edit vercel.json, not this
file, when a route changes.

Usage:
    python serve.py          # serves on http://localhost:8000
    python serve.py 3000     # custom port
"""
import http.server
import json
import os
import re
import sys
import urllib.parse

ROOT = os.path.dirname(os.path.abspath(__file__))
CONFIG_PATH = os.path.join(ROOT, "vercel.json")


def _parse_port(argv):
    for arg in argv[1:]:
        if arg.isdigit():
            return int(arg)
    return 8000


PORT = _parse_port(sys.argv)

MIME = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".svg": "image/svg+xml",
    ".ico": "image/x-icon",
    ".pdf": "application/pdf",
    ".doc": "application/msword",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".txt": "text/plain; charset=utf-8",
    ".xml": "application/xml",
    ".sql": "text/plain; charset=utf-8",
    ".json": "application/json",
}


def load_rewrites(config_path=CONFIG_PATH):
    """Return (exact, patterns) built from the vercel.json rewrite table.

    exact:    {"/about": "/about.html", ...}
    patterns: [(compiled_regex, destination), ...] for :id / :path* sources.
    """
    with open(config_path, encoding="utf-8") as fh:
        config = json.load(fh)
    exact = {}
    patterns = []
    for rule in config.get("rewrites", []):
        source = urllib.parse.unquote(rule["source"])
        destination = rule["destination"]
        if ":path*" in source:
            prefix = source.split(":path*", 1)[0].rstrip("/")
            patterns.append((re.compile("^" + re.escape(prefix) + "(?:/.*)?$"), destination))
        elif ":id" in source:
            prefix, _, suffix = source.partition(":id")
            patterns.append((re.compile("^" + re.escape(prefix) + "([^/]+)" + re.escape(suffix) + "$"), destination))
        else:
            exact[source] = destination
    return exact, patterns


EXACT_REWRITES, PARAM_REWRITES = load_rewrites()


class Zone7Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def do_GET(self):
        path = urllib.parse.unquote(urllib.parse.urlparse(self.path).path)
        if path in ("", "/"):
            self.serve_file("/index.html")
            return

        normalized = path.rstrip("/") or "/"
        destination = EXACT_REWRITES.get(path) or EXACT_REWRITES.get(normalized)
        if destination:
            self.serve_rewrite(destination)
            return

        for pattern, dest in PARAM_REWRITES:
            match = pattern.match(path)
            if match:
                self.serve_rewrite(dest, *match.groups())
                return

        self.serve_file(path, range_support=True)

    def serve_rewrite(self, destination, *args):
        dest = destination
        for value in args:
            dest = dest.replace(":id", urllib.parse.quote(value, safe=""))
        target = urllib.parse.unquote(dest.split("?", 1)[0])
        if target == "/404.html":
            self.serve_not_found()
            return
        if target.startswith("/api/"):
            self.send_error(404, "Serverless function not available in local preview")
            return
        self.serve_file(target)

    def serve_not_found(self):
        self.serve_file("/404.html", status=404)

    def serve_file(self, rel, range_support=False, status=200):
        target = os.path.normpath(os.path.join(ROOT, rel.lstrip("/")))
        if not target.startswith(ROOT):
            if rel != "/404.html":
                self.serve_not_found()
            else:
                self.send_error(404, "Not Found")
            return
        if not os.path.isfile(target) and not os.path.splitext(rel)[1]:
            alt = target + ".html"
            if os.path.isfile(alt):
                target = alt
        if not os.path.isfile(target):
            if rel != "/404.html":
                self.serve_not_found()
                return
            self.send_error(404, "Not Found")
            return
        ext = os.path.splitext(target)[1].lower()
        ctype = MIME.get(ext, "application/octet-stream")
        size = os.path.getsize(target)
        range_header = self.headers.get("Range")
        if range_support and range_header:
            m = re.match(r"bytes=(\d*)-(\d*)", range_header)
            if m:
                start = int(m.group(1)) if m.group(1) else 0
                end = int(m.group(2)) if m.group(2) else size - 1
                if start >= size:
                    self.send_response(416)
                    self.send_header("Content-Range", "bytes */%d" % size)
                    self.end_headers()
                    return
                end = min(end, size - 1)
                length = end - start + 1
                self.send_response(206)
                self.send_header("Content-Type", ctype)
                self.send_header("Accept-Ranges", "bytes")
                self.send_header("Content-Range", "bytes %d-%d/%d" % (start, end, size))
                self.send_header("Content-Length", str(length))
                self.end_headers()
                with open(target, "rb") as f:
                    f.seek(start)
                    self.wfile.write(f.read(length))
                return
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(size))
        self.end_headers()
        with open(target, "rb") as f:
            self.wfile.write(f.read())

    def log_message(self, fmt, *args):
        sys.stderr.write("[%s] %s\n" % (self.address_string(), fmt % args))


if __name__ == "__main__":
    server = http.server.ThreadingHTTPServer(("127.0.0.1", PORT), Zone7Handler)
    print(f"Zone 7 preview server running at http://localhost:{PORT}")
    print("Clean URLs come from vercel.json (%d fixed, %d pattern routes)." % (len(EXACT_REWRITES), len(PARAM_REWRITES)))
    for source in list(EXACT_REWRITES)[:12]:
        print(f"  http://localhost:{PORT}{source}")
    print("Press Ctrl+C to stop.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
