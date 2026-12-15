from datetime import date, timedelta
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import archives
import book_metrics
import memory
from novel import init
from studio import dispatch


class NotebookTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        env = patch.dict(os.environ, NOVEL_SLANG_DIR=folder.name)
        env.start()
        self.addCleanup(env.stop)
        self.book = Path(folder.name) / '雾港'
        init(self.book, '通用', '第三人称')
        self.material = dict(kind='对白', title='告别', tags='港口', content='在下个码头见。')
        self.review = dict(body='未保存的正文。', line='主线', view='甲', focus='时间',
                           notes={'读者': dict(model='例子', opinion='补上日期')})

    def call(self, op, n=1, **fields):
        return dispatch(self.book, dict(op=op, n=n, **fields))

    def test_material_conflict_and_isolation(self):
        key = self.call('material_save', **self.material)
        other = self.book.parent / '山城'
        init(other, '通用', '第三人称')
        self.assertFalse(dispatch(other, dict(op='materials', n=1))['rows'])
        new = self.call('material_save', **key, **dict(self.material, content='雾散再见。'))
        with self.assertRaises(ValueError):
            self.call('material_delete', **key)
        self.assertEqual(self.call('materials', 2)['rows'][0]['content'], '雾散再见。')
        self.call('material_delete', **new)
        with self.assertRaises(ValueError):
            self.call('material_save', **new, **self.material)

    def test_review_tracking_is_chapter_scoped(self):
        first = self.call('review_store', **self.review)
        self.call('review_store', **dict(self.review, view='乙'))
        self.assertEqual(len(self.call('reviews')['rows']), 2)
        self.assertNotIn('body', self.call('reviews')['rows'][0])
        with self.assertRaises(ValueError):
            self.call('review_read', 2, id=first['id'])
        new = self.call('review_mark', **first, role='读者', status='已修改', memo='补上了')
        self.assertEqual(self.call('reviews')['rows'][1]['pending'], 0)
        with self.assertRaises(ValueError):
            self.call('review_delete', **first)
        self.assertEqual(self.call('review_read', **new)['marks']['读者']['memo'], '补上了')
        self.call('review_delete', **new)
        self.assertEqual(len(self.call('reviews')['rows']), 1)
        self.assertFalse(self.call('load')['body'])

    def test_backup_includes_notebook_without_injecting_memory(self):
        self.call('material_save', **self.material)
        key = self.call('review_store', **self.review)
        values = dict(font='宋体', size=19, spacing=2, center=True, goal=2000, target=100000)
        self.call('layout_save', layout=values, rev=0)
        with self.assertRaises(ValueError):
            self.call('layout_save', layout=values, rev=0)
        restored = self.book.parent / '恢复'
        archives.recover(Path(archives.backup(self.book)), restored)
        self.book = restored
        self.assertEqual(self.call('layout')['layout'], values)
        self.assertEqual(self.call('materials')['rows'][0]['title'], '告别')
        self.assertEqual(self.call('review_read', **key)['body'], self.review['body'])
        context = str(memory.context(self.book, 1))
        for value in (self.material['content'], self.review['body'], '补上日期'):
            self.assertNotIn(value, context)

    def test_daily_net_changes_across_chapters_and_days(self):
        today = date(2026, 1, 2)
        with memory.database(self.book) as db:
            for n, body, offset in [(1, '昨日。', 7), (2, '新章。', 1), (1, '昨日重现。', 1), (2, '删。', 0)]:
                day = today - timedelta(days=offset)
                db.execute("INSERT INTO versions(n,body,facts,created) VALUES(?,?,'{}',datetime(?,'utc'))",
                           (n, body, str(day) + ' 12:00:00'))
        result = book_metrics.daily(self.book, today)
        self.assertEqual(result['total'], 5)
        self.assertEqual(result['week'], 3)
        self.assertEqual(result['days'][str(today)], -1)
        self.assertEqual(result['days']['2026-01-01'], 4)

    def test_legacy_untagged_name_remains_ambiguous(self):
        with memory.database(self.book) as db:
            memory.record(db, 1, '李明离开。', {'人物': {'李明': {'身份': '船长'}}})
            memory.record(db, 2, '李明（医生）来访。', {'人物': {'李明（医生）': {'身份': '医生'}}})
        result = self.call('quality')
        self.assertEqual(result['people'], {'李明': [], '李明（医生）': [2]})
        self.assertEqual(result['uncertain'], {'李明': [1]})

    def test_quality_handles_aliases_namesakes_and_reopened_clues(self):
        self.assertFalse(self.call('quality')['pacing'])
        with memory.database(self.book) as db:
            memory.record(db, 1, '李明上船，老吴递给吴伯船票。', {
                '人物': {'李明（医生）': {'身份': '医生'}, '李明（船长）': {'身份': '船长'}},
                '别名': {'老吴': '吴伯', '吴伯': '李明（医生）'}, '伏笔': {'票': '埋入'}, '期限': {'票': 2}})
            memory.record(db, 2, '李明（船长）收起了船票。', {'伏笔': {'票': '已回收'}})
            memory.record(db, 3, '又来了一张船票。', {'伏笔': {'票': '重新埋入'}})
        result = self.call('quality')
        self.assertEqual(result['people'], {'李明（医生）': [1], '李明（船长）': [2]})
        self.assertEqual(result['uncertain'], {'李明': [1]})
        self.assertEqual(result['clues'], [dict(name='票', first=1, last=3, due=None, status='重新埋入')])
        self.assertEqual(len(result['pacing']), 3)
