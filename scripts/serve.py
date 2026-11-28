#!/usr/bin/env python3
"""Serve the site locally: python3 scripts/serve.py [port]"""
import functools
import http.server
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
os.chdir(ROOT)
port = int(sys.argv[1]) if len(sys.argv) > 1 else 8417
class NoCache(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


handler = functools.partial(NoCache, directory=str(ROOT))
print(f"Serving {ROOT} at http://127.0.0.1:{port}/", flush=True)
http.server.ThreadingHTTPServer(("127.0.0.1", port), handler).serve_forever()
