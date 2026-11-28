"""Serve the FieldSync app on loopback without third-party packages."""
from argparse import ArgumentParser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit


ASSETS = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/styles.css": ("styles.css", "text/css; charset=utf-8"),
    "/app.mjs": ("app.mjs", "text/javascript; charset=utf-8"),
    "/core.mjs": ("core.mjs", "text/javascript; charset=utf-8"),
    "/worker.js": ("worker.js", "text/javascript; charset=utf-8"),
}


class Workshop(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_asset(send_body=True)

    def do_HEAD(self):
        self.send_asset(send_body=False)

    def send_asset(self, send_body):
        asset = ASSETS.get(urlsplit(self.path).path)
        if asset is None:
            self.send_error(404)
            return
        name, media_type = asset
        body = Path(__file__).with_name("static").joinpath(name).read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", media_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'")
        self.end_headers()
        if send_body:
            self.wfile.write(body)


def main():
    parser = ArgumentParser(description="Open the FieldSync checklist on your computer.")
    parser.add_argument("command", choices=["serve"])
    parser.add_argument("--port", default=8152, type=int)
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error("Choose a port from 1 to 65535.")
    with ThreadingHTTPServer(("127.0.0.1", args.port), Workshop) as server:
        print(f"FieldSync is running at http://127.0.0.1:{args.port}/", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
