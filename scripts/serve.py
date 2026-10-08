#!/usr/bin/env python3
"""Сервер демо Holo (публичное, наружу — через туннель scripts/up.sh).

  python3 scripts/serve.py demo [--port 8090] [--api http://127.0.0.1:5000]

Слушает только 127.0.0.1 и отдаёт только demo/, core/ и vendor/ — скрипты,
студия и история репозитория через него недоступны.

/api/v1/* проксируется в holo-web (--api). Ссылки на файлы в ответах API
(…/api/v1/files/…) переписываются на адрес, с которого пришёл запрос, — так
демо работает по одной ссылке и не зависит от адреса туннеля holo-web.

Студия эффектов — отдельный сервер: studio/server (./studio.sh).
"""
import argparse
import http.client
import http.server
import json
import os
import re
import sys
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent.parent

HOP = {'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailers',
       'transfer-encoding', 'upgrade', 'content-length', 'content-encoding', 'host'}
API_URL_RE = re.compile(rb'https?://[^"\s/]+(/api/v1/)')

DEMO_DIRS = ('demo', 'core', 'vendor')
DENY_PARTS = {'.git', '.share'}


def make_handler(mode, api):
    class Handler(http.server.SimpleHTTPRequestHandler):
        protocol_version = 'HTTP/1.1'

        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=str(ROOT), **kwargs)

        def end_headers(self):
            if not getattr(self, '_proxied', False):
                self.send_header('Cache-Control', 'no-cache')
            super().end_headers()

        def log_message(self, fmt, *args):
            sys.stderr.write('[%s] %s %s\n' % (mode, self.address_string(), fmt % args))

        # --- маршруты --------------------------------------------------------
        def route(self):
            path = urlsplit(self.path).path
            query = urlsplit(self.path).query
            if path.startswith('/api/v1/') or path == '/api/v1':
                return ('proxy', api, path, True)
            if path in ('/', '/index.html'):
                return ('redirect', '/demo/' + ('?' + query if query else ''))
            return ('static',)

        # Доступ решается по итоговому пути на диске, после всех ../ и %2e%2e:
        # демо — только внутри demo/, core/, vendor/; нигде — .git и .share.
        def translate_path(self, path):
            real = os.path.realpath(super().translate_path(path))
            root = os.path.realpath(ROOT)
            rel = os.path.relpath(real, root)
            parts = rel.split(os.sep)
            if rel.startswith('..') or DENY_PARTS.intersection(parts):
                return os.path.join(root, '.denied-nonexistent')
            if parts[0] not in DEMO_DIRS:
                return os.path.join(root, '.denied-nonexistent')
            return real

        def handle_any(self, method):
            r = self.route()
            if r[0] == 'proxy':
                return self.proxy(method, *r[1:])
            if r[0] == 'redirect':
                self.send_response(302)
                self.send_header('Location', r[1])
                self.send_header('Content-Length', '0')
                self.end_headers()
                return
            if method == 'GET':
                return super().do_GET()
            if method == 'HEAD':
                return super().do_HEAD()
            return self.send_error(405)

        def do_GET(self):
            self.handle_any('GET')

        def do_HEAD(self):
            self.handle_any('HEAD')

        def do_POST(self):
            self.send_error(405)

        def do_OPTIONS(self):
            # Без CORS-заголовков: чужим страницам кросс-доменные запросы не разрешаются.
            self.send_response(204)
            self.send_header('Content-Length', '0')
            self.end_headers()

        # --- прокси ----------------------------------------------------------
        def proxy(self, method, upstream, path, rewrite):
            self._proxied = True
            u = urlsplit(upstream)
            query = urlsplit(self.path).query
            target = u.path.rstrip('/') + path + ('?' + query if query else '')
            body = None
            headers = {k: v for k, v in self.headers.items() if k.lower() not in HOP and k.lower() not in ('origin', 'referer', 'cookie', 'authorization')}
            conn_cls = http.client.HTTPSConnection if u.scheme == 'https' else http.client.HTTPConnection
            try:
                conn = conn_cls(u.hostname, u.port, timeout=60)
                conn.request(method, target, body=body, headers=headers)
                resp = conn.getresponse()
            except OSError:
                data = json.dumps({'error': {'code': 'UNAVAILABLE', 'message': 'holo-web не отвечает'}}).encode()
                self.send_response(503)
                self.send_header('Content-Type', 'application/json; charset=utf-8')
                self.send_header('Content-Length', str(len(data)))
                self.send_header('Cache-Control', 'no-store')
                self.end_headers()
                if method != 'HEAD':
                    self.wfile.write(data)
                return
            ctype = resp.getheader('Content-Type', '')
            out_headers = [(k, v) for k, v in resp.getheaders() if k.lower() not in HOP]
            if rewrite and 'json' in ctype:
                data = resp.read()
                proto = self.headers.get('X-Forwarded-Proto') or 'http'
                host = self.headers.get('X-Forwarded-Host') or self.headers.get('Host') or '127.0.0.1'
                origin = ('%s://%s' % (proto.split(',')[0].strip(), host)).encode()
                data = API_URL_RE.sub(lambda m: origin + m.group(1), data)
                self.send_response(resp.status)
                for k, v in out_headers:
                    self.send_header(k, v)
                self.send_header('Content-Length', str(len(data)))
                self.end_headers()
                if method != 'HEAD':
                    self.wfile.write(data)
                conn.close()
                return
            # Файлы (GLB до десятков МБ) — потоком.
            self.send_response(resp.status)
            for k, v in out_headers:
                self.send_header(k, v)
            length = resp.getheader('Content-Length')
            if length is not None:
                self.send_header('Content-Length', length)
                self.end_headers()
                if method != 'HEAD':
                    while True:
                        chunk = resp.read(64 * 1024)
                        if not chunk:
                            break
                        self.wfile.write(chunk)
            else:
                data = resp.read()
                self.send_header('Content-Length', str(len(data)))
                self.end_headers()
                if method != 'HEAD':
                    self.wfile.write(data)
            conn.close()

    return Handler


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('mode', choices=['demo'])
    ap.add_argument('--port', type=int)
    ap.add_argument('--api', default='http://127.0.0.1:5000', help='holo-web: Hosting стенда (по умолчанию :5000)')
    a = ap.parse_args()
    port = a.port or 8090
    http.server.ThreadingHTTPServer.allow_reuse_address = True
    http.server.ThreadingHTTPServer.daemon_threads = True
    server = http.server.ThreadingHTTPServer(('127.0.0.1', port), make_handler(a.mode, a.api))
    print('[%s] http://127.0.0.1:%d  (API: %s)' % (a.mode, port, a.api), flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == '__main__':
    main()
