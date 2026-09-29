#!/usr/bin/env python3
"""Статический сервер просмотрщика для scripts/share.sh.

Отличия от `python3 -m http.server`:
- Cache-Control: no-cache — телефон через туннель всегда получает свежий код;
- js/config.js отдаётся с актуальным DEFAULT_API: адрес API берётся при
  каждом запросе (переменная HOLO_API или файл HOLO_API_FILE), так что после
  перезапуска туннеля API править config.js руками не нужно.

Запуск: python3 scripts/serve.py [порт]   (слушает только 127.0.0.1)
"""
import http.server
import os
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8090


def current_api():
    path = os.environ.get('HOLO_API_FILE')
    if path:
        try:
            value = Path(path).read_text().strip()
            if value.startswith(('https://', 'http://')):
                return value
        except OSError:
            pass
    return os.environ.get('HOLO_API') or None


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def end_headers(self):
        self.send_header('Cache-Control', 'no-cache')
        super().end_headers()

    def do_GET(self):
        if self.path.split('?', 1)[0] == '/js/config.js':
            return self.send_config()
        return super().do_GET()

    def send_config(self):
        body = (ROOT / 'js' / 'config.js').read_text(encoding='utf-8')
        api = current_api()
        if api:
            body = re.sub(r"DEFAULT_API:\s*'[^']*'", "DEFAULT_API: '%s'" % api.replace("'", ''), body, count=1)
        data = body.encode('utf-8')
        self.send_response(200)
        self.send_header('Content-Type', 'text/javascript; charset=utf-8')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, fmt, *args):
        sys.stderr.write('[viewer] %s %s\n' % (self.address_string(), fmt % args))


if __name__ == '__main__':
    http.server.ThreadingHTTPServer.allow_reuse_address = True
    server = http.server.ThreadingHTTPServer(('127.0.0.1', PORT), Handler)
    print('[viewer] http://127.0.0.1:%d  (API: %s)' % (PORT, current_api() or 'из js/config.js'), flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
