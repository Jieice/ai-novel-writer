import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

SCRIPTS = Path(__file__).resolve().parents[1] / 'scripts'
sys.path.insert(0, str(SCRIPTS))
import memory
from novel import init
from studio import dispatch


class SearchTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.book = Path(tmp.name) / '渡口'
        init(self.book, '通用', '第三人称')
        for n, body in enumerate(['吴伯上了船。', '信封还在。', '老吴打开暗格。'], 1):
            (self.book / f'正文卷/第{n}章.md').write_text(body, encoding='utf8')
        memory.sync(self.book)

    def test_aliases_only_apply_after_reveal(self):
        memory.save(self.book, 2, {'别名': {'吴伯': '老吴'}})
        self.assertEqual(memory.context(self.book, 2, '老吴')['hits'], [])
        hits = memory.context(self.book, 3, '老吴')['hits']
        self.assertEqual(hits[-1]['chapter'], 1)
        self.assertEqual(hits[-1]['matched'], '吴伯')
        self.assertIn('吴伯上了船', hits[-1]['excerpt'])
        self.assertNotIn('暗格', str(hits))
        self.assertEqual(memory.context(self.book, 4, '吴伯')['hits'][0]['chapter'], 3)
        memory.save(self.book, 2, {})
        self.assertEqual(memory.context(self.book, 3, '老吴')['hits'], [])

    def test_search_all_and_before(self):
        memory.save(self.book, 2, {'摘要': '渡船失踪'})
        cmd = [sys.executable, '-X', 'utf8', str(SCRIPTS / 'novel.py'), 'search', str(self.book), '船 暗格 船']
        hits = json.loads(subprocess.check_output(cmd))['hits']
        self.assertEqual([(h['chapter'], h['source']) for h in hits], [(3, '正文'), (2, '事实'), (1, '正文')])
        args = dict(op='search', n=3, query='船 暗格')
        self.assertEqual(dispatch(self.book, args)['hits'], hits[1:])
        self.assertEqual(dispatch(self.book, dict(args, whole=True))['hits'], hits)
        self.assertEqual(json.loads(subprocess.check_output(cmd + ['--before', '2']))['hits'], hits[2:])
        memory.save(self.book, 3, body='天亮了。')
        self.assertEqual(dispatch(self.book, dict(args, whole=True))['hits'], hits[1:])
        with self.assertRaises(ValueError):
            dispatch(self.book, dict(args, query=' '))

    def test_due_alerts_follow_chapter_and_recovery(self):
        memory.save(self.book, 1, {'伏笔': {'船票': '埋入'}, '期限': {'船票': 2}})
        self.assertEqual(memory.context(self.book, 2)['reminders'],
                         [dict(key='船票', due=2, chapter=1, status='本章到期')])
        self.assertEqual(dispatch(self.book, dict(op='load', n=3))['reminders'][0]['status'], '已逾期')
        memory.save(self.book, 2, {'伏笔': {'船票': '已回收'}})
        self.assertEqual(memory.context(self.book, 3)['reminders'], [])
        self.assertEqual(len(memory.context(self.book, 2)['reminders']), 1)

    def test_pagination(self):
        for n in range(4, 25):
            (self.book / f'正文卷/第{n}章.md').write_text('潮声', encoding='utf8')
        memory.sync(self.book)
        first = memory.search(self.book, '潮声')
        second = memory.search(self.book, '潮声', offset=first['next_offset'])
        self.assertEqual([r['chapter'] for r in first['hits'] + second['hits']], list(range(24, 3, -1)))
        self.assertIsNone(second['next_offset'])
