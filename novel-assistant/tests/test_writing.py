import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from urllib.error import HTTPError
from urllib.request import Request, urlopen

SCRIPTS = Path(__file__).resolve().parents[1] / 'scripts'
sys.path.insert(0, str(SCRIPTS))
from novel import init
import memory
from studio import load_model_config


class WritingTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.book = Path(tmp.name) / '渡口'
        init(self.book, '悬疑推理', '第三人称')
        for n, line in enumerate(['旧信。', '风停了。', '后文秘密。'], 1):
            (self.book / f'正文卷/第{n}章.md').write_text(line, encoding='utf8')
        self.gate = self.book / 'continue'

    def start(self, models=None):
        cmd = [sys.executable, '-X', 'utf8', str(SCRIPTS / 'novel.py'), 'studio', str(self.book)]
        if models:
            config = self.book.parent / 'models.json'
            config.write_text(json.dumps(models), encoding='utf8')
            cmd += ['--models', str(config)]
        proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, encoding='utf8',
                                env=dict(os.environ, HOME=str(self.book.parent), USERPROFILE=str(self.book.parent)))
        self.addCleanup(proc.stdout.close)
        self.addCleanup(proc.wait, 10)
        self.addCleanup(proc.kill)
        self.url = proc.stdout.readline().strip().rstrip('/')
        self.assertTrue(self.url.startswith('http://127.0.0.1:'))

    def request(self, **data):
        return urlopen(Request(self.url + '/book', json.dumps(data).encode(),
                               {'Content-Type': 'application/json', 'Origin': self.url}), timeout=10)

    def test_stream_is_preview_only(self):
        program = """
import json, sys, time
from pathlib import Path
packet = json.load(sys.stdin)
assert '后文秘密' not in str(packet)
assert packet['写前记忆']['previous'] == '旧信。'
assert packet['选段'] == '潮水' and packet['正文'] == '潮水退了。'
assert packet['要求'] == '少用形容词'
assert '仅润色选段' in packet['任务']
print('渡', end='', flush=True)
for _ in range(500):
    if Path(sys.argv[1]).exists():
        break
    time.sleep(.01)
else:
    sys.exit(2)
print('船', end='')
"""
        self.start({'默认': [sys.executable, '-X', 'utf8', '-c', program, str(self.gate)]})
        with self.request(op='load', n=2) as response:
            page = json.load(response)
        self.assertEqual(page['models'], ['默认'])
        self.assertNotIn(str(self.gate), str(page))
        with self.request(op='write', n=2, mode='润色', body='潮水退了。', selection='潮水',
                          model='默认', instruction='少用形容词') as response:
            first = next(json.loads(line) for line in response if 'text' in json.loads(line))
            self.assertEqual(first['text'], '渡')
            with self.request(op='load', n=2) as status_response:
                concurrent = json.load(status_response)
            self.assertEqual(concurrent['models'], ['默认'])
            with self.assertRaises(HTTPError) as busy:
                self.request(op='write', n=2, mode='续写', model='默认')
            self.assertEqual(busy.exception.code, 409)
            busy.exception.close()
            self.gate.touch()
            rest = [json.loads(line) for line in response]
        self.assertEqual(''.join(r.get('text', '') for r in rest), '船', rest)
        self.assertTrue(rest[-1]['done'])
        self.assertEqual((self.book / '正文卷/第2章.md').read_text(encoding='utf8'), '风停了。')
        self.assertEqual(memory.context(self.book, 3)['previous'], '风停了。')
        self.assertEqual(len(memory.history(self.book, 2)), 1)

    def test_model_error_is_reported_without_saving(self):
        program = "import sys; sys.stderr.write('模型拒绝'); sys.exit(7)"
        self.start({'失败模型': [sys.executable, '-X', 'utf8', '-c', program]})
        with self.request(op='write', n=2, mode='续写', body='风停了。', model='失败模型') as response:
            events = [json.loads(line) for line in response]
        self.assertIn('状态码 7', events[-1]['error'])
        self.assertNotIn('模型拒绝', str(events))
        self.assertTrue(events[-1]['done'])
        self.assertEqual((self.book / '正文卷/第2章.md').read_text(encoding='utf8'), '风停了。')

    def test_model_timeout_is_reported(self):
        program = "import time; print('部分结果', flush=True); time.sleep(10)"
        self.start({'默认': [sys.executable, '-X', 'utf8', '-c', program], '超时秒数': 1})
        with self.request(op='write', n=2, mode='续写', body='风停了。', model='默认') as response:
            events = [json.loads(line) for line in response]
        self.assertIn('部分结果', ''.join(event.get('text', '') for event in events))
        self.assertEqual(events[-1], {'error': '模型运行超时', 'done': True})
        self.assertEqual((self.book / '正文卷/第2章.md').read_text(encoding='utf8'), '风停了。')

    def test_model_config_requires_absolute_command(self):
        config = self.book.parent / 'invalid-models.json'
        config.write_text(json.dumps({'默认': ['python', '-c', 'print(1)']}), encoding='utf8')
        with self.assertRaises(ValueError):
            load_model_config(config)

    def test_model_config_reads_shared_timeout(self):
        config = self.book.parent / 'models-timeout.json'
        config.write_text(json.dumps({'默认': [sys.executable, '-c', 'print(1)'],
                                      '超时秒数': 45}), encoding='utf8')
        models, timeout = load_model_config(config)
        self.assertEqual(timeout, 45)
        self.assertEqual(list(models), ['默认'])

    def test_invalid_write_requests(self):
        self.start({'默认': [sys.executable, '-c', 'print(1)']})
        for change in [dict(model='其他'), dict(n=2**63), dict(n=5), dict(mode='未知'),
                       dict(mode='润色'), dict(mode='润色', selection='不存在')]:
            with self.subTest(change=change), self.assertRaises(HTTPError) as error:
                self.request(**(dict(op='write', n=1, model='默认', mode='续写', body='原文') | change))
            self.assertEqual(error.exception.code, 400)
            error.exception.close()

    def test_continue_new_chapter_then_save(self):
        program = """
import json, sys
packet = json.load(sys.stdin)
assert packet['章号'] == 4 and packet['选段'] == ''
assert packet['写前记忆']['previous'] == '后文秘密。'
assert packet['正文'].endswith('潮水退了。')
print('他看见了船。', end='')
"""
        self.start({'默认': [sys.executable, '-X', 'utf8', '-c', program]})
        body = '风' * 30000 + '潮水退了。'
        with self.request(op='write', n=4, mode='续写', model='默认', body=body) as response:
            events = [json.loads(line) for line in response]
        self.assertEqual(events[-1], {'done': True})
        extra = ''.join(event.get('text', '') for event in events)
        self.assertEqual(extra, '他看见了船。')
        path = self.book / '正文卷/第4章.md'
        self.assertFalse(path.exists())
        self.assertEqual(memory.history(self.book, 4), [])
        with self.request(op='save', n=4, body=body + extra, facts={}, revision=0) as response:
            self.assertEqual(len(json.load(response)['history']), 1)
        self.assertEqual(path.read_text(encoding='utf8'), body + extra)
