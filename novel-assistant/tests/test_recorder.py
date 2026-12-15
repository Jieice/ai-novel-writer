from pathlib import Path
import json
import os
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import memory
import recorder
import studio
from novel import init


class RecorderTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        env = patch.dict(os.environ, NOVEL_SLANG_DIR=folder.name)
        env.start()
        self.addCleanup(env.stop)
        self.book = Path(folder.name) / '渡口'
        init(self.book, '通用', '第三人称')
        self.request = dict(n=1, body='她买了一张船票。', model='记录员', revision=0)

    def test_quotes_and_fields(self):
        result = {'人物': {'她': {'身份': '乘客', '年龄': 20}}, '收支': {'她/船票': 1},
                  '依据': {'收支/她/船票': '买了一张船票', '人物/她/年龄': '二十岁'}}
        rows = recorder.parse('```json\n' + json.dumps(result) + '\n```', self.request['body'])
        self.assertEqual(len(rows), 2)
        self.assertIsNone(rows[0]['quote'])
        result['依据']['人物/她/年龄'] = '二十岁'
        self.assertEqual(recorder.parse(json.dumps(result), '她二十岁。')[1]['value'], 20)
        self.assertEqual(rows[-1], dict(path=['收支', '她/船票'], value=1, quote='买了一张船票'))
        for invalid in ('[]', '{', '{"摘要":"甲","摘要":"乙"}', '{"日期":"2021-02-29"}',
                        '{"收支":{"钱":true}}', '{"收支":{"钱":99999999999999999}}', '{"收支":{"":0}}'):
            with self.assertRaises(ValueError):
                recorder.parse(invalid, '')

    def test_local_command_without_future(self):
        memory.save(self.book, 1, {'人物': {'甲': {'身份': '船工'}, '乙': {'秘密': '龙宫'}}}, body='港口。', revision=0)
        current = memory.save(self.book, 2, {'摘要': '本章旧稿'}, body='夜。', revision=0)
        memory.save(self.book, 3, {'规则': {'考验': '后文秘密'}}, body='黎明。', revision=0)
        cfg = {'记录员': [sys.executable, '-X', 'utf8', '-c',
                       'import json,sys;d=json.load(sys.stdin);assert d["正文"]=="甲上船。";'
                       'assert "船工" in str(d) and all(s not in str(d) for s in ("龙宫","本章旧稿","后文秘密"));'
                       'print(json.dumps({"摘要":"甲上船"}))']}
        data = dict(self.request, n=2, body='甲上船。', revision=current['version'])
        result = recorder.suggest(self.book, data, cfg, 10)
        self.assertEqual(result['rows'][0]['value'], '甲上船')
        self.assertEqual(len(memory.history(self.book, 2)), 1)
        memory.save(self.book, 1, {'摘要': '修改前文'})
        with self.assertRaisesRegex(ValueError, '重新提取'):
            studio.dispatch(self.book, dict(data, op='save_memory', facts={'摘要': '甲上船'}, base=result['base']))
        self.assertEqual(studio.load(self.book, 2)['body'], '夜。')

    def test_profile_item_and_location_need_complete_labels(self):
        memory.save(self.book, 1, {'规则': {'物品/铜锁（东）': '甲', '物品/铜锁（西）': '乙',
                                        '地点/云城（南）': '开', '地点/云城（北）': '关'}}, body='清晨。', revision=0)
        fields = {'人物': {'甲': {'标志性道具': '铜锁', '所在地': '云城'}}}
        data = dict(self.request, n=2, body='甲在云城捡起铜锁。')
        with patch.object(recorder.editorial, 'model_call', return_value=json.dumps(fields)):
            result = recorder.suggest(self.book, data, {'记录员': []}, 10)
        self.assertEqual(result['rows'], [])
        self.assertEqual(len(result['warnings']), 2)
        report = studio.dispatch(self.book, dict(op='world', n=2, facts=fields))
        self.assertEqual(len([r for r in report['findings'] if r['kind'] == '同名']), 2)
        fields['人物']['甲'] = {'标志性道具': '铜锁（西）', '所在地': '云城（南）'}
        with patch.object(recorder.editorial, 'model_call', return_value=json.dumps(fields)):
            result = recorder.suggest(self.book, data, {'记录员': []}, 10)
        self.assertEqual([r.get('manual') for r in result['rows']], [True, True])

    def test_concurrent_change_during_generation(self):
        def update(*args):
            memory.save(self.book, 1, {}, body='另一版。', revision=0)
            return '{}'
        with patch.object(recorder.editorial, 'model_call', side_effect=update):
            with self.assertRaisesRegex(ValueError, '重新载入'):
                recorder.suggest(self.book, self.request, {'记录员': []}, 10)
        self.assertEqual(studio.load(self.book, 1)['body'], '另一版。')
