import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import editorial
import memory
import recorder
import studio
from novel import init


class TrackingTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        env = patch.dict(os.environ, NOVEL_SLANG_DIR=tmp.name)
        env.start()
        self.addCleanup(env.stop)
        self.book = Path(tmp.name) / '月河'
        init(self.book, '通用', '第三人称')
        self.first = {'规则': {'物品/玉佩（家传）': '阿禾', '物品/玉佩（仿制）': '老吴',
                             '势力/青云宗（东）': '封山', '势力/青云宗（西）': '招徒',
                             '地点/青云宗（旧址）': '已毁', '地点/青云宗（新址）': '开放'},
                      '伏笔': {'来信（甲）': '埋入', '来信（乙）': '埋入'},
                      '期限': {'来信（甲）': 3, '来信（乙）': 3}}
        self.save(1, self.first)

    def save(self, n, facts):
        return memory.save(self.book, n, facts, body='阿禾打开来信。', revision=0)

    def test_categories_and_deadlines(self):
        self.save(2, {'规则': {'势力/青云宗（东）': '解散', '地点/青云宗（旧址）': '重建'},
                      '伏笔': {'来信（甲）': '已回收'}})
        ctx = memory.context(self.book, 3)
        self.assertEqual(ctx['state']['规则']['势力/青云宗（西）'], '招徒')
        self.assertEqual(ctx['state']['规则']['地点/青云宗（新址）'], '开放')
        self.assertEqual([r['key'] for r in ctx['reminders']], ['来信（乙）'])
        self.assertNotIn('重建', str(memory.context(self.book, 2)))
        self.assertIn('同名设定', ctx)
        self.assertEqual(ctx['同名设定']['势力']['青云宗'], ['青云宗（东）', '青云宗（西）'])

    def test_ambiguous_references(self):
        self.save(2, {'收支': {'阿禾/玉佩': -1}, '规则前提': {'势力/青云宗': '招徒'},
                      '地点': '青云宗', '期限': {'来信': 5}, '伏笔': {'来信': '已回收'}})
        issues = studio.dispatch(self.book, dict(op='audit', n=2))['findings']
        messages = [i['message'] for i in issues if i['conflict'] and i['chapter'] == 2]
        for example in ('玉佩（家传）', '青云宗（东）', '青云宗（新址）', '来信（甲）'):
            self.assertIn(example, str(messages))
        self.assertEqual(len(memory.context(self.book, 3)['reminders']), 2)

    def test_transfer_restore_and_old_names(self):
        gift = self.save(2, {'规则前提': {'物品/玉佩（家传）': '阿禾'}, '规则': {'物品/玉佩（家传）': '阿宁'}})
        third = {'规则前提': {'物品/玉佩（家传）': '阿禾'}}
        result = studio.dispatch(self.book, dict(op='world', n=3, facts=third))
        self.assertTrue(any(i['kind'] == '物品' and '第2章' in i['message'] and '阿宁' in i['message']
                            for i in result['findings']))
        memory.save(self.book, 2, {})
        revised = studio.dispatch(self.book, dict(op='world', n=3, facts=third))
        self.assertFalse(any(i['kind'] == '物品' for i in revised['findings']))
        self.assertEqual(len(revised['reminders']), 2)
        memory.save(self.book, 2, restore=gift['version'])
        self.assertEqual(memory.context(self.book, 3)['state']['规则']['物品/玉佩（家传）'], '阿宁')
        self.save(3, {'伏笔': {'钥匙': '埋入'}})
        self.assertIn('未标记', str(self.save(4, {'伏笔': {'钥匙（铜）': '埋入'}})['issues']))

    def test_extraction_and_manual_review(self):
        body = '阿禾把玉佩交给阿宁，读完来信。'
        reply = {'规则': {'物品/玉佩（新造）': '阿宁'}, '收支': {'阿禾/玉佩': -1},
                 '伏笔': {'来信（甲）': '已回收'}, '期限': {'来信': 4}, '地点': '青云宗',
                 '依据': {'伏笔/来信（甲）': '读完来信'}}
        data = dict(n=2, body=body, model='测试', revision=0)
        with patch.object(editorial, 'model_call', return_value=json.dumps(reply)) as call:
            result = recorder.suggest(self.book, data, {'测试': []}, 10)
        before = call.call_args.args[-1]['章前']
        self.assertIn('物品/玉佩（家传）', before['规则'])
        self.assertNotIn('青云宗', str(before))
        self.assertEqual([row['path'] for row in result['rows']], [['伏笔', '来信（甲）']])
        self.assertTrue(result['rows'][0]['manual'])
        self.assertIn('玉佩', str(result['warnings']))
        self.assertFalse(memory.history(self.book, 2))

    def test_draft_tags_and_ambiguous_owner(self):
        self.save(2, {'人物': {'李明（甲）': {'身份': '邮差'}, '李明（乙）': {'身份': '医生'}}})
        data = dict(n=3, body='李明拿起扇子。', model='测试', revision=0,
                    tracked={'规则': ['物品/扇子（纸）', '物品/扇子（绢）', '地点/山庄（北）']})
        reply = {'规则': {'物品/扇子（纸）': '李明', '物品/扇子（绢）': '李明（甲）'}, '收支': {'扇子': -1}}
        with patch.object(editorial, 'model_call', return_value=json.dumps(reply)) as call:
            result = recorder.suggest(self.book, data, {'测试': []}, 10)
        self.assertNotIn('山庄', str(call.call_args.args[-1]))
        self.assertIn('同名人物', str(result['warnings']))
        self.assertEqual([r['path'] for r in result['rows']], [['规则', '物品/扇子（绢）']])
        self.assertTrue(result['rows'][0]['manual'])

    def test_cli_preserves_tagged_facts(self):
        self.save(2, {'伏笔': {'来信（甲）': '已回收'}, '收支': {'阿禾/玉佩（家传）': -1}})
        with patch.object(editorial, 'model_call', return_value='{"摘要":"来信拆开了"}'):
            editorial.extract(self.book, 2, {})
        self.assertEqual(studio.load(self.book, 2)['facts']['伏笔'], {'来信（甲）': '已回收'})
        with patch.object(editorial, 'model_call', return_value='{"收支":{"阿禾/玉佩（家传）":1}}'):
            with self.assertRaisesRegex(ValueError, '已登记'):
                editorial.extract(self.book, 2, {})
        self.assertEqual(studio.load(self.book, 2)['facts']['收支'], {'阿禾/玉佩（家传）': -1})

    def test_cli_does_not_replace_ambiguous_records(self):
        self.save(2, {'伏笔': {'来信（乙）': '已回收'}})
        with patch.object(editorial, 'model_call', return_value='{"伏笔":{"来信":"已回收"}}'):
            with self.assertRaisesRegex(ValueError, '来信'):
                editorial.extract(self.book, 2, {})
        self.assertEqual(len(memory.history(self.book, 2)), 1)
