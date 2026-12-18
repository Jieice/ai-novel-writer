from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import time
from concurrent.futures import ThreadPoolExecutor
import os
from pathlib import Path
import sys
import tempfile
from threading import Thread
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import prose_wash as humanize
import model_api as ai
from novel import init
from studio import create_server, prepare_write


class StubModel(BaseHTTPRequestHandler):
    def do_POST(self):
        request = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        self.server.calls.append(request)
        reply = self.server.replies.pop(0) if self.server.replies else '洗后的正文。'
        self.send_response(200)
        self.end_headers()
        body = dict(choices=[dict(message=dict(content=reply), finish_reason='stop')])
        self.wfile.write(json.dumps(body, ensure_ascii=False).encode())

    def log_message(self, *args):
        pass


class HumanizeTest(unittest.TestCase):
    def start(self, server):
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        Thread(target=server.serve_forever, args=(0.02,), daemon=True).start()
        return f'http://127.0.0.1:{server.server_port}'

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        env = patch.dict(os.environ, NOVEL_SLANG_DIR=folder.name)
        env.start()
        self.addCleanup(env.stop)
        self.book = Path(folder.name) / '雨夜渡口'
        init(self.book, '悬疑推理', '第三人称')
        db = patch.object(ai, 'profile_db', return_value=self.book.parent / 'profiles.db')
        db.start()
        self.addCleanup(db.stop)
        self.stub = ThreadingHTTPServer(('127.0.0.1', 0), StubModel)
        self.stub.calls = []
        self.stub.replies = []
        self.stub_url = self.start(self.stub) + '/v1'
        self.workbench = create_server(self.book)
        self.url = self.start(self.workbench)

    def post(self, op, **fields):
        req = Request(self.url + '/book', json.dumps(dict(op=op, **fields)).encode(),
                      {'Content-Type': 'application/json', 'Origin': self.url})
        with urlopen(req, timeout=5) as response:
            return json.load(response)

    def save_profile(self, name, model='demo', temperature=1.0):
        data = self.post('save_profile', profile=dict(
            name=name, url=self.stub_url, model=model, key='', temperature=temperature, tokens=2048))
        return next(p['revision'] for p in data['profiles'] if p['name'] == name)

    def test_ordered_local_requests_and_changed_chapter(self):
        rev = self.save_profile('洗稿')
        lock = self.workbench.write_lock
        with patch('local_runner.slot_for_url', return_value={'id': 'local'}), ThreadPoolExecutor(3) as pool:
            self.assertTrue(lock.acquire())
            pending = []
            try:
                for i in range(3):
                    pending.append(pool.submit(self.post, 'humanize', n=1, body=f'第{i}段', model='洗稿',
                                               revision=0 if i < 2 else 1, profileRevision=rev))
                    end = time.monotonic() + 3
                    while self.post('local_progress')['queued'] < i + 1:
                        self.assertLess(time.monotonic(), end)
                        time.sleep(0.01)
            finally:
                lock.release()
            self.assertTrue(pending[0].result()['text'])
            self.assertTrue(pending[1].result()['text'])
            with self.assertRaises(HTTPError) as err:
                pending[2].result()
            self.assertIn('已修改', err.exception.read().decode())
            self.assertEqual(len(self.stub.calls), 2)
            for i, call in enumerate(self.stub.calls):
                self.assertIn(f'第{i}段', call['messages'][1]['content'])
            self.assertEqual(lock.status(), dict(task=None, queued=0))

    def test_large_paragraph_and_abnormal_batch_output(self):
        source = '甲' * 3000 + '。”' + '乙' * 2400
        parts = humanize.split_chunks(source)
        self.assertEqual(''.join(parts), source)
        self.assertLessEqual(max(map(len, parts)), humanize.CHUNK_LIMIT)
        rev = self.save_profile('洗稿')
        self.stub.replies = ['多写了情节。' * 50]
        with self.assertRaisesRegex(ValueError, '超过原文'):
            humanize.run(self.book, dict(body='夜色深了。', model='洗稿', profileRevision=rev),
                         self.workbench.models, 5, batch=True)

    def test_natural_style_opt_in_does_not_affect_default(self):
        base = dict(n=1, mode='续写', model='本机', body='雨还在下。', instruction='推进冲突')
        default_pkt = prepare_write(self.book, base, {'本机': []})[1]
        self.assertEqual(default_pkt['要求'], '推进冲突')
        natural_pkt = prepare_write(self.book, dict(base, naturalStyle=True), {'本机': []})[1]
        self.assertIn('网文白话', natural_pkt['要求'])
        self.assertIn('推进冲突', natural_pkt['要求'])

    def test_humanize_strips_think_and_supports_typo_stage(self):
        wash_rev = self.save_profile('去AI洗稿', model='novel-humanize-4b', temperature=1.0)
        main_rev = self.save_profile('默认', model='muse-30b', temperature=0.9)
        self.stub.replies = ['<think>内部思考</think>\n雨点砸在铁皮顶上，阿禾抱紧了包。', '雨点砸在铁皮顶上，阿禾抱紧了包。']
        res = self.post('humanize', n=1, body='雨从青石板缝里漏下来。',
                        model='去AI洗稿', profileRevision=wash_rev,
                        typoModel='默认', typoRevision=main_rev)
        self.assertEqual(res['text'], '雨点砸在铁皮顶上，阿禾抱紧了包。')
        self.assertEqual(res['chunks'], 1)
        self.assertTrue(res['typoFixed'])
        self.assertEqual(len(self.stub.calls), 2)
        first = self.stub.calls[0]
        self.assertEqual(first['messages'][0]['content'], humanize.HUMANIZE_SYSTEM)
        self.assertEqual(first['top_k'], 20)
        self.assertEqual(first['presence_penalty'], 0.3)
        self.assertEqual(first['chat_template_kwargs'], {'enable_thinking': False})
        second = self.stub.calls[1]
        self.assertEqual(second['messages'][0]['content'], humanize.TYPO_SYSTEM)
        self.assertEqual(second['messages'][1]['content'], '雨点砸在铁皮顶上，阿禾抱紧了包。')

    def test_humanize_rejects_missing_chunk_after_stripping_thinking(self):
        rev = self.save_profile('洗稿')
        self.stub.replies = ['第一段。', '<think>思考</think>']
        with self.assertRaises(HTTPError) as error:
            self.post('humanize', n=1, body='第一段。' * 400 + '\n\n' + '第二段。' * 400,
                      model='洗稿', profileRevision=rev)
        self.assertEqual(error.exception.code, 400)
        error.exception.close()

    def test_humanize_chunks_long_chapter_and_rejects_stale_revision(self):
        wash_rev = self.save_profile('去AI洗稿', model='novel-humanize-4b')
        p1 = '第一段。' * 400
        p2 = '第二段。' * 400
        self.stub.replies = ['洗完第一段。', '洗完第二段。']
        res = self.post('humanize', n=1, body=p1 + '\n\n' + p2,
                        model='去AI洗稿', profileRevision=wash_rev)
        self.assertEqual(res['chunks'], 2)
        self.assertEqual(res['text'], '洗完第一段。\n\n洗完第二段。')
        with self.assertRaises(HTTPError) as ctx:
            self.post('humanize', n=1, body='短正文。', model='去AI洗稿', profileRevision='stale')
        ctx.exception.close()
        self.assertEqual(ctx.exception.code, 400)


if __name__ == '__main__':
    unittest.main()
