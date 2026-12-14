from pathlib import Path
import json
import os
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from novel import init
import slang
import lexicon
from studio import dispatch, prepare_write


class SlangTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        home = Path(temp.name)
        env = patch.dict(os.environ, NOVEL_SLANG_DIR=str(home / '词库'))
        env.start()
        self.addCleanup(env.stop)
        local = patch.object(Path, 'home', return_value=home)
        local.start()
        self.addCleanup(local.stop)
        self.book = home / '新书'
        init(self.book, '都市神豪', '第三人称')
        self.data = dict(n=1, model='本地', mode='润色', body='老板说加班。小李在直播。', selection='老板说加班。')

    def write(self, **style):
        return prepare_write(self.book, dict(self.data, style=style), {'本地': []})[1]['要求']

    def test_offline_and_limits(self):
        with patch.object(slang, 'fetch') as fetch:
            self.assertEqual(self.write(level='关闭'), '')
            self.assertIn('画饼', self.write(level='自然'))
            self.assertNotIn('嘴替', self.write(level='高强度'))
            with self.assertRaises(ValueError):
                self.write(level='自然', terms=['摸鱼', '画饼'])
            with self.assertRaises(ValueError):
                dispatch(self.book, dict(op='slang_refresh', n=1, keyword='画饼'))
            fetch.assert_not_called()
        self.assertNotIn('画饼', slang.guidance(self.book, dict(level='自然'), '老板', '又是画饼。'))

    def test_period_and_voice_scope(self):
        other = self.book.parent / '旧书'
        init(other, '历史架空', '第一人称')
        dispatch(self.book, dict(op='voice_save', n=1, name='小李', role='主播', note='少用感叹号'))
        self.assertIn('少用感叹号', self.write(speaker='小李'))
        self.assertEqual(dispatch(other, dict(op='slang', n=1))['voices'], [])
        opts = dict(level='自然', terms=['画饼'])
        self.assertNotIn('画饼', slang.guidance(other, opts, '老板'))
        self.assertIn('画饼', slang.guidance(other, dict(opts, modern=True), '老板'))
        dispatch(self.book, dict(op='voice_delete', n=1, name='小李'))
        with self.assertRaises(ValueError):
            self.write(speaker='小李')

    def test_lookup_and_cache(self):
        example = {'items': [dict(title='虚构词', summary='虚构释义', tags=['示例'], aliases=['虚构别名'])]}
        request = dict(op='slang_refresh', n=1, keyword='虚构词', online=True, body='不要发出去')
        with patch.object(slang, 'fetch', return_value=example) as fetch:
            dispatch(self.book, request)
            fetch.assert_called_once_with('梗百科', '虚构词')
        with patch.object(slang, 'fetch', side_effect=TimeoutError):
            result = dispatch(self.book, request)
        self.assertIn('暂不可用', result['notice'])
        self.assertNotIn('虚构释义', self.write(level='活跃'))
        self.assertIn('虚构释义', self.write(level='活跃', terms=['虚构词']))
        self.assertIn('虚构别名', slang.library('虚构词')[0]['虚构词']['tags'])

    def test_heat_and_retirement(self):
        def update(term):
            responses = [dict(items=[]), dict(list=[dict(keyword=term)]), TimeoutError()]
            with patch.object(slang, 'fetch', side_effect=responses):
                slang.refresh('')
        update('画饼')
        self.assertTrue(slang.library()[0]['画饼']['hot'])
        update('无关词')
        self.assertIn('已离榜', slang.library()[0]['画饼']['heat'])
        self.assertNotIn('画饼', self.write(level='自然'))
        self.assertIn('画饼', self.write(level='自然', terms=['画饼']))

    def call(self, op, n=1, **values):
        return dispatch(self.book, dict(op=op, n=n, **values))

    def test_chapter_override_and_preview(self):
        self.call('year_save', bookYear=2021, chapterYear=2010)
        self.assertEqual(self.call('slang', 2)['year'], 2021)
        self.assertIn('2010', self.write())
        hint = self.write(level='自然')
        self.assertIn('给力', hint)
        self.assertNotIn('画饼', hint)
        self.assertEqual(self.call('style_preview', style={'level': '自然'}, excerpt=self.data['selection'])['text'], hint)
        with self.assertRaises(ValueError):
            self.write(level='自然', terms=['破防'])
        with self.assertRaises(ValueError):
            self.call('year_save', bookYear=2019, chapterYear=True)
        self.assertEqual(self.call('year_save', chapterYear=None)['year'], 2021)
        self.assertIn('破防', self.write(level='自然', terms=['破防']))
        self.assertIsNone(self.call('year_save', bookYear=None)['year'])

    def test_year_evidence(self):
        with slang.storage() as db:
            db.execute("INSERT INTO terms VALUES('样词','说明','老板','2010-01-01')")
            db.execute("INSERT INTO sightings VALUES('给力','贴吧','2024-02-02')")
        self.call('year_save', bookYear=2010)
        self.assertIn('给力', self.write(level='自然'))
        self.assertEqual(self.call('slang', query='样词')['terms'], [])
        self.assertFalse(self.call('slang', query='样词', allYears=True)['terms'][0]['fits'])
        for year, match in [(2023, True), (2024, False), (2025, True)]:
            self.call('year_save', bookYear=year)
            self.assertEqual(bool(self.call('slang', query='情绪价值')['terms']), match)
        self.call('year_save', bookYear=1980)
        self.assertIn('不添加网络梗', self.write(level='自然'))

    def test_import_and_manual_priority(self):
        row = dict(title='样词', summary='解释', source='自编资料', tags='老板', periods='1997-1999，2003')
        self.call('import_terms', rows=[row])
        self.call('year_save', bookYear=1999)
        self.assertNotIn('解释', self.write(level='自然'))
        self.assertIn('解释', self.write(level='自然', terms=['样词']))
        self.call('period_save', title='样词', periods='1998,2005')
        self.call('import_terms', rows=[dict(row, summary='修订')])
        self.assertEqual(self.call('slang')['terms'], [])
        with self.assertRaises(ValueError):
            self.call('import_terms', rows=[dict(row, title='不应保留'), dict(row, periods='2003-2001')])
        self.call('period_save', title='样词', periods='')
        self.assertEqual([r['summary'] for r in self.call('slang')['terms']], ['修订'])

    def test_batch_resume_and_page(self):
        file = self.book.parent / '样例.jsonl'
        lines = [json.dumps(dict(title=f'自编{i:04}', summary='说明', source='演示', periods='1990')) for i in range(1001)]
        file.write_text('\n'.join(lines + ['{']), encoding='utf8')
        with self.assertRaises(ValueError):
            lexicon.import_file(file, 0)
        file.write_text('\n'.join(lines), encoding='utf8')
        self.assertEqual(lexicon.import_file(file, 1000)['imported'], 1)
        self.call('year_save', bookYear=1990)
        first = self.call('slang')
        self.assertTrue(first['more'])
        self.assertEqual(len(first['terms']), 20)
        self.assertEqual(self.call('slang', offset=20)['terms'][0]['title'], '自编0020')
        self.assertEqual(self.call('slang', query='自编1000')['terms'][0]['title'], '自编1000')

    def test_voice_samples_revisions(self):
        body = '小李说：“对呀，走吧。”\n小李问：“对呀，你累吗？”\n老小李说：“别认错。”\n“无归属。”'
        rev = self.call('save', body=body, facts={}, revision=0)['revision']
        self.call('save', 2, body='小李说：“未来。”', facts={}, revision=0)
        self.call('voice_save', name='小李', role='玩家', note='轻声')
        rows = self.call('voice_samples', 2, name='小李')['rows']
        self.assertEqual(len(rows), 2)
        style = dict(speaker='小李', samples=[r['id'] for r in rows])
        hint = self.call('style_preview', 2, style=style, excerpt='')['text']
        self.assertIn('「对呀」2次', hint)
        self.assertNotIn('你累吗', hint)
        self.assertIn('轻声', hint)
        self.call('save', body='小李说：“另一个版本。”', facts={}, revision=rev)
        with self.assertRaises(ValueError):
            self.call('style_preview', 2, style=style, excerpt='')
