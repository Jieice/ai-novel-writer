from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import sys
import tempfile
from threading import Thread
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import model_api as ai
from novel import init
from studio import create_server


class ExampleModel(BaseHTTPRequestHandler):
    def do_POST(self):
        request = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        self.server.calls.append((self.path, self.headers.get('Authorization'), request))
        self.send_response(self.server.code)
        self.end_headers()
        reply = dict(message=dict(content=self.server.text), finish_reason=self.server.reason)
        self.wfile.write(json.dumps(dict(choices=[reply])).encode())

    def log_message(self, *args):
        pass


class ProfilesTest(unittest.TestCase):
    def start(self, server):
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        Thread(target=server.serve_forever, args=(0.02,), daemon=True).start()
        return f'http://127.0.0.1:{server.server_port}'

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.book = Path(folder.name) / '渡口'
        init(self.book, '通用', '作者自定')
        db = patch.object(ai, 'profile_db', return_value=self.book.parent / 'profiles.db')
        db.start()
        self.addCleanup(db.stop)
        self.model = ThreadingHTTPServer(('127.0.0.1', 0), ExampleModel)
        self.model.calls = []
        self.model.text, self.model.reason, self.model.code = '潮水退了。', 'stop', 200
        self.fields = dict(url=self.start(self.model) + '/v1/', name='本机', model='demo',
                           key='test-placeholder', temperature=0.4, tokens=300)
        self.url = self.start(create_server(self.book))

    def post(self, op, **fields):
        req = Request(self.url + '/book', json.dumps(dict(op=op, **fields)).encode(),
                      {'Content-Type': 'application/json', 'Origin': self.url})
        with urlopen(req, timeout=5) as response:
            return json.load(response)

    def write(self, rev):
        return self.post('write', n=1, body='未保存的草稿。', mode='续写', model='本机', profileRevision=rev)

    def test_preview_and_restart(self):
        self.post('test_profile', profile=self.fields)
        self.assertNotIn('草稿', str(self.model.calls))
        self.assertFalse(ai.profile_db().exists())
        item = self.post('save_profile', profile=self.fields)['profiles'][0]
        self.assertNotIn(self.fields['key'], str(self.post('load')))
        self.assertNotIn(self.fields['key'].encode(), ai.profile_db().read_bytes())
        self.assertEqual(self.write(item['revision']), dict(text=self.model.text, done=True))
        path, auth, data = self.model.calls[-1]
        self.assertEqual(path, '/v1/chat/completions')
        self.assertEqual(auth, 'Bearer test-placeholder')
        self.assertIn('未保存的草稿', str(data))
        self.assertEqual(data['max_tokens'], 300)
        self.assertFalse((self.book / '正文卷/第1章.md').exists())
        self.url = self.start(create_server(self.book))
        item = self.post('load')['profiles'][0]
        self.assertFalse(item['ready'])
        with self.assertRaises(HTTPError) as error:
            self.write(item['revision'])
        error.exception.close()
        self.assertEqual(len(self.model.calls), 2)
        self.assertEqual(self.post('delete_profile', profile=item)['models'], [])
        self.assertFalse(ai.read_profiles())

    def test_character_prompt_over_http(self):
        rev = self.post('save_profile', profile=self.fields)['profiles'][0]['revision']
        self.post('save', n=1, body='密室开了。', revision=0, facts={
            '人物': {'阿禾': {'秘密': '隐藏身份'}, '老吴': {'身份': '船长'}},
            '摘要': '暗号', '认知': {'阿禾/有风': '知情', '阿禾/金库': '怀疑', '老吴/玉佩': '知道'}})
        for mode, selection in [('续写', ''), ('润色', '岸边')]:
            self.post('write', n=2, body='岸边见。', mode=mode, selection=selection, model='本机',
                      profileRevision=rev, perspective='阿禾')
            prompt = str(self.model.calls[-1][2]['messages'])
            for word in ('阿禾', '有风', '岸边', '视角'):
                self.assertIn(word, prompt)
            for word in ('密室', '隐藏身份', '老吴', '暗号', '金库', '玉佩'):
                self.assertNotIn(word, prompt)

    def test_changed_destination(self):
        item = self.post('save_profile', profile=self.fields)['profiles'][0]
        changed = dict(item, url=item['url'] + '/other/chat/completions')
        updated = self.post('save_profile', profile=changed)['profiles'][0]
        with self.assertRaises(HTTPError) as error:
            self.write(item['revision'])
        error.exception.close()
        self.assertFalse(self.model.calls)
        self.write(updated['revision'])
        self.assertEqual(self.model.calls[0][:2], ('/v1/other/chat/completions', None))

    def test_incomplete_responses(self):
        rev = self.post('save_profile', profile=self.fields)['profiles'][0]['revision']
        for reason, code, text in [('length', 200, '半句'), ('stop', 401, '错误详情'),
                                   ('stop', 200, '未保存的草稿。'), ('stop', 200, '')]:
            self.model.reason, self.model.code, self.model.text = reason, code, text
            with self.assertRaises(HTTPError) as error:
                self.write(rev)
            with error.exception as response:
                self.assertEqual(response.code, 400)
                self.assertNotIn('错误详情', json.load(response)['error'])

    def test_invalid_fields(self):
        for change in [dict(url='http://example.org'), dict(url='https://example.org/?key=value'),
                       dict(url='https://user@example.org'), dict(tokens=True), dict(temperature=-1)]:
            with self.assertRaises(ValueError):
                ai.profile(self.fields | change)

    def test_record_preview_confirm_and_retry(self):
        rev = self.post('save_profile', profile=self.fields)['profiles'][0]['revision']
        data = dict(n=1, revision=0, body='买了一张船票。', model='本机', profileRevision=rev)
        self.model.text = json.dumps({'收支': {'船票': 1}, '依据': {'收支/船票': '一张船票'}})
        result = self.post('suggest', **data)
        self.assertEqual(result['rows'][0]['quote'], '一张船票')
        self.assertIn('记录员', str(self.model.calls[-1]))
        self.assertFalse((self.book / '正文卷/第1章.md').exists())
        saved = self.post('save_memory', **data, base=result['base'], facts={'收支': {'船票': 1}})
        self.assertEqual(saved['state']['余额'], {'船票': 1})
        data['revision'] = saved['revision']
        retry = self.post('suggest', **data)
        again = self.post('save_memory', **data, base=retry['base'], facts=saved['facts'])
        self.assertEqual(len(again['history']), 1)
        self.assertEqual(again['state']['余额'], {'船票': 1})
        for response in ['无记录', '{"未知":1}']:
            self.model.text = response
            with self.assertRaises(HTTPError) as error:
                self.post('suggest', **data)
            error.exception.close()
        self.assertEqual(self.post('load')['revision'], data['revision'])
