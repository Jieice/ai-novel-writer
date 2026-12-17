import json
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from urllib.request import ProxyHandler, Request, build_opener

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import model_api as ai
import novel
import studio


class _FakeSSEHandler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        length = int(self.headers.get('Content-Length', 0))
        _ = self.rfile.read(length)
        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream; charset=utf-8')
        self.end_headers()
        for piece in ('雨声', '落在', '青石板上。'):
            evt = {'choices': [{'delta': {'content': piece}, 'finish_reason': None}]}
            self.wfile.write(f"data: {json.dumps(evt, ensure_ascii=False)}\n\n".encode('utf-8'))
            self.wfile.flush()
        end = {'choices': [{'delta': {}, 'finish_reason': 'stop'}]}
        self.wfile.write(f"data: {json.dumps(end)}\n\ndata: [DONE]\n\n".encode('utf-8'))
        self.wfile.flush()


class TestStep1Ops(unittest.TestCase):
    def test_import_read_and_delete_chapter(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / '导入测试'
            novel.init(root, '通用', '第三人称')
            sample = (
                '第1章 雾起\n\n码头起雾了。\n\n'
                '第2章 船鸣\n\n远处的汽笛响了两声。\n\n'
                '第3章 残页\n\n账本只剩半张。'
            )
            imp = studio.dispatch(root, dict(op='import_txt', n=0, text=sample), {})
            self.assertEqual(imp['imported'], 3)
            self.assertEqual(imp['firstChapter'], 1)

            all_ch = studio.dispatch(root, dict(op='read_all', n=0), {})
            self.assertEqual([c['n'] for c in all_ch['chapters']], [1, 2, 3])

            after_del = studio.dispatch(root, dict(op='delete_chapter', n=2), {})
            self.assertEqual([c['n'] for c in after_del['chapters']], [1, 3])
            self.assertTrue(any((root / '.novel' / 'trash').glob('第2章_*')))

    def test_sse_stream_write_end_to_end(self):
        fake = HTTPServer(('127.0.0.1', 0), _FakeSSEHandler)
        t_fake = threading.Thread(target=fake.serve_forever, daemon=True)
        t_fake.start()
        try:
            prof = ai.profile(dict(
                name='SSE测试',
                url=f'http://127.0.0.1:{fake.server_port}/v1',
                model='mock-sse',
                key='',
                temperature=0.7,
                tokens=1024,
            ))
            with tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp) / '流式测试'
                novel.init(root, '通用', '第三人称')
                srv = studio.create_server(root, 0, models={'SSE测试': prof})
                t_srv = threading.Thread(target=srv.serve_forever, daemon=True)
                t_srv.start()
                try:
                    url = f'http://127.0.0.1:{srv.server_port}'
                    req = Request(
                        url + '/book',
                        json.dumps(dict(
                            op='write',
                            stream=True,
                            n=1,
                            mode='续写',
                            model='SSE测试',
                            profileRevision=prof.revision,
                            body='夜深了。',
                            instruction='接着写',
                        )).encode('utf-8'),
                        {'Content-Type': 'application/json', 'Origin': url},
                    )
                    client = build_opener(ProxyHandler({}))
                    with client.open(req, timeout=10) as resp:
                        lines = [json.loads(line) for line in resp.read().decode('utf-8').splitlines() if line.strip()]
                    pieces = [e['text'] for e in lines if 'text' in e]
                    self.assertEqual(pieces, ['雨声', '落在', '青石板上。'])
                    self.assertTrue(lines[-1].get('done'))
                finally:
                    srv.shutdown_event.set()
                    srv.shutdown()
                    srv.server_close()
        finally:
            fake.shutdown()
            fake.server_close()


if __name__ == '__main__':
    unittest.main()
