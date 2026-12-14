"""单书本机工作台。"""
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
from pathlib import Path
import sqlite3

from export import export
from review import inspect_text
import memory as m

WEB = Path(__file__).resolve().parents[1] / 'web'


def load(root, n):
    with m.database(root) as db:
        chapters = [dict(r) for r in db.execute(
            'SELECT n,id,length(body) AS size,substr(body,1,60) AS heading FROM current ORDER BY n')]
        latest = chapters[-1]['n'] if chapters else 0
        n = n or latest or 1
        row = db.execute('SELECT * FROM current WHERE n=?', (n,)).fetchone()
        if not row and n != latest + 1:
            raise ValueError('请重新载入目录')
        report = m.replay(db.execute('SELECT n,facts FROM current WHERE n<=? ORDER BY n', (n,)))
    return dict(title=root.name, chapters=chapters, number=n, history=m.history(root, n),
                revision=row['id'] if row else 0, body=row['body'] if row else '',
                facts=json.loads(row['facts']) if row else {}, **report)


def dispatch(root, data):
    op = data['op']
    n = data.get('n', 0)
    if type(n) is not int or not (0 <= n <= 2**63-1) or (not n and op != 'load'):
        raise ValueError('章号无效')
    if op == 'load':
        return load(root, n)
    if op == 'check':
        return inspect_text(data['body'], n)
    if op == 'export':
        return dict(path=str(export(root, n)))
    if op == 'preview':
        with m.database(root) as db:
            row = db.execute('SELECT body,facts FROM versions WHERE id=? AND n=?',
                             (data['id'], n)).fetchone()
            if not row:
                raise ValueError('找不到版本')
            return dict(row)
    revision = data['revision']
    if type(revision) is not int:
        raise ValueError('缺少版本号')
    if op == 'restore':
        m.save(root, n, revision=revision, restore=data['id'])
    elif op == 'save':
        body, facts = data['body'], data['facts']
        m.validate(facts)
        if revision:
            m.save(root, n, body=body, facts=facts, revision=revision)
        else:
            if load(root, n)['revision']:
                raise ValueError('章节已存在，请重新载入')
            errors = inspect_text(body, n)['errors']
            if errors:
                raise ValueError('，'.join(errors))
            folder = root / '正文卷'
            if any(folder.glob(f'第{n}章*')):
                raise ValueError('本地已有同章文件，请先同步')
            with (folder / f'第{n}章.md').open('x', encoding='utf8') as f:
                f.write(body)
            m.save(root, n, facts)
    else:
        raise ValueError('未知操作')
    return load(root, n)


class Handler(BaseHTTPRequestHandler):
    def reply(self, payload, mime='application/json', status=200):
        if not isinstance(payload, bytes):
            payload = json.dumps(payload, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header('Content-Type', mime + '; charset=utf-8')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; object-src 'none'")
        self.send_header('Content-Length', str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def do_GET(self):
        assets = {'/': ('index.html', 'text/html'), '/app.js': ('app.js', 'text/javascript'),
                  '/style.css': ('style.css', 'text/css')}
        if self.path not in assets:
            return self.send_error(404)
        name, mime = assets[self.path]
        self.reply((WEB / name).read_bytes(), mime)

    def do_POST(self):
        host = f'127.0.0.1:{self.server.server_port}'
        if (self.path != '/book' or self.headers.get('Host') != host
                or self.headers.get('Origin') != 'http://' + host
                or self.headers.get_content_type() != 'application/json'):
            return self.send_error(403)
        try:
            length = int(self.headers['Content-Length'])
            if length <= 0 or length > 8 * 1024 * 1024:
                return self.send_error(413)
            data = json.loads(self.rfile.read(length))
            self.reply(dispatch(self.server.root, data))
        except (OSError, ValueError, KeyError, TypeError, AttributeError, sqlite3.Error) as exc:
            self.reply(dict(error=str(exc)), status=400)


def serve(root, port):
    m.sync(root)
    with HTTPServer(('127.0.0.1', port), Handler) as server:
        server.root = root
        print(f'http://127.0.0.1:{server.server_port}/', flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
        return 0
