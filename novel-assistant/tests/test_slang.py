from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from novel import init
import slang
from studio import dispatch, prepare_write


class SlangTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        home = Path(temp.name)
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
        self.assertIn('虚构别名', slang.library()[0]['虚构词']['tags'])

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
