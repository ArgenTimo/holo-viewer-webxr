#!/usr/bin/env python3
"""Сервер приложений Holo: демо (публичное) и студия (только этот компьютер).

  python3 scripts/serve.py demo   [--port 8090] [--api http://127.0.0.1:5000]
  python3 scripts/serve.py studio [--port 8091] [--api http://127.0.0.1:5000]

Оба слушают только 127.0.0.1. Наружу демо выводит туннель (scripts/share.sh).

Демо отдаёт только demo/, core/ и vendor/ — студия, скрипты и история
репозитория через него недоступны. Студия отдаёт всё, кроме .git.

/api/v1/* проксируется в holo-web (--api). Ссылки на файлы в ответах API
(…/api/v1/files/…) переписываются на адрес, с которого пришёл запрос, — так
демо работает по одной ссылке и не зависит от адреса туннеля holo-web.

Студия дополнительно проксирует функции holo-web (/__fn → эмулятор :5001) и
сама подписывает запросы локальным пользователем «studio-local»: студия —
внутренний инструмент, входа в ней нет. Работает только с эмуляторами: они не
проверяют подпись токена (skipTokenVerification), а боевой holo-web такой
токен не примет.
"""
import argparse
import base64
import http.client
import http.server
import json
import os
import re
import sys
import time
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent.parent

HOP = {'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailers',
       'transfer-encoding', 'upgrade', 'content-length', 'content-encoding', 'host'}
API_URL_RE = re.compile(rb'https?://[^"\s/]+(/api/v1/)')

DEMO_DIRS = ('demo', 'core', 'vendor')
DENY_PARTS = {'.git', '.share'}


def studio_token(project):
    """Неподписанный ID-токен для эмулятора функций (см. описание модуля)."""
    enc = lambda o: base64.urlsafe_b64encode(json.dumps(o, separators=(',', ':')).encode()).rstrip(b'=').decode()
    now = int(time.time())
    return enc({'alg': 'none', 'typ': 'JWT'}) + '.' + enc({
        'iss': 'https://securetoken.google.com/' + project, 'aud': project,
        'auth_time': now, 'iat': now, 'exp': now + 3600,
        'sub': 'studio-local', 'user_id': 'studio-local', 'email': 'studio@holo.local',
        'firebase': {'identities': {}, 'sign_in_provider': 'custom'},
    }) + '.'


def make_handler(mode, api, fn, port):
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
            # Для holo-hub: «студия жива» и какая модель открыта (у студии эффектов — своя, из holo-web).
            if mode == 'studio' and path == '/api/state':
                return ('state',)
            if path.startswith('/api/v1/') or path == '/api/v1':
                return ('proxy', api, path, True)
            if mode == 'studio' and path.startswith('/__fn/'):
                return ('proxy', fn, path[len('/__fn'):], False)
            home = '/demo/' if mode == 'demo' else '/studio/'
            if path in ('/', '/index.html', '/view.html'):
                return ('redirect', home + ('?' + query if query else ''))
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
            if mode == 'demo' and parts[0] not in DEMO_DIRS:
                return os.path.join(root, '.denied-nonexistent')
            return real

        # Студия подписывает запросы к holo-web сама, поэтому принимает их только
        # от себя: Host — этот компьютер (защита от DNS rebinding), а запись —
        # только со своей страницы (Origin), чтобы чужой сайт в браузере не мог
        # отправить запрос от имени студии (CSRF).
        def allowed(self, write):
            if mode != 'studio':
                return True
            host = (self.headers.get('Host') or '').lower()
            if host not in ('127.0.0.1:%d' % port, 'localhost:%d' % port):
                return False
            if write:
                origin = self.headers.get('Origin')
                if origin is None or origin.lower() not in ('http://127.0.0.1:%d' % port, 'http://localhost:%d' % port):
                    return False
            return True

        def handle_any(self, method):
            if not self.allowed(False):
                return self.send_error(403, 'Forbidden')
            r = self.route()
            if r[0] == 'proxy':
                return self.proxy(method, *r[1:])
            if r[0] == 'redirect':
                self.send_response(302)
                self.send_header('Location', r[1])
                self.send_header('Content-Length', '0')
                self.end_headers()
                return
            if r[0] == 'state':
                data = json.dumps({'studio': 'fx', 'model_id': None}).encode()
                self.send_response(200)
                self.send_header('Content-Type', 'application/json; charset=utf-8')
                self.send_header('Content-Length', str(len(data)))
                self.end_headers()
                if method != 'HEAD':
                    self.wfile.write(data)
                return
            if r[0] == 'missing':
                return self.send_error(404, 'Not found')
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
            if not self.allowed(True):
                return self.send_error(403, 'Forbidden')
            r = self.route()
            if r[0] == 'proxy' and mode == 'studio':
                return self.proxy('POST', *r[1:])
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
            if method == 'POST':
                length = int(self.headers.get('Content-Length') or 0)
                body = self.rfile.read(length) if length else b''
            headers = {k: v for k, v in self.headers.items() if k.lower() not in HOP and k.lower() not in ('origin', 'referer', 'cookie', 'authorization')}
            if mode == 'studio' and upstream == fn:
                project = path.strip('/').split('/')[0] or 'demo-holo-web'
                headers['Authorization'] = 'Bearer ' + studio_token(project)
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
    ap.add_argument('mode', choices=['demo', 'studio'])
    ap.add_argument('--port', type=int)
    ap.add_argument('--api', default='http://127.0.0.1:5000', help='holo-web: Hosting стенда (по умолчанию :5000)')
    ap.add_argument('--fn', default='http://127.0.0.1:5001', help='эмулятор функций holo-web (только студия)')
    a = ap.parse_args()
    port = a.port or (8090 if a.mode == 'demo' else 8091)
    http.server.ThreadingHTTPServer.allow_reuse_address = True
    http.server.ThreadingHTTPServer.daemon_threads = True
    server = http.server.ThreadingHTTPServer(('127.0.0.1', port), make_handler(a.mode, a.api, a.fn, port))
    print('[%s] http://127.0.0.1:%d  (API: %s)' % (a.mode, port, a.api), flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == '__main__':
    main()
