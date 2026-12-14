import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import memory
import recorder
import studio
from novel import init


class IdentityTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        env = patch.dict(os.environ, NOVEL_SLANG_DIR=folder.name)
        env.start()
        self.addCleanup(env.stop)
        self.root = Path(folder.name) / '同名'
        init(self.root, '通用', '第三人称')

    def save(self, n, facts, body='海上起雾。'):
        return memory.save(self.root, n, facts, body=body, revision=0)

    def test_unmarked_role_change_warns_without_rewriting(self):
        self.save(1, {'人物': {'李明': {'身份': '医生', '秘密': '怕血'}}})
        self.save(2, {'人物': {'李明': {'身份': '船长'}}})
        ctx = memory.context(self.root, 3)
        self.assertIn('同名', str(ctx['issues']))
        self.assertNotIn('船长', str(memory.context(self.root, 2)))
        self.assertEqual(len(memory.history(self.root, 1)), 1)

    def test_shared_alias_does_not_expand_to_wrong_person(self):
        self.save(1, {'别名': {'老李': '李明（医生）'}}, '老李来了。')
        self.save(2, {'别名': {'老李': '李明（船长）'}})
        self.assertEqual(memory.search(self.root, '李明（医生）', before=2)['hits'][0]['matched'], '老李')
        self.assertFalse(any(h['chapter'] == 1 for h in memory.search(self.root, '李明（船长）')['hits']))
        self.assertNotIn('老李', memory.context(self.root, 3)['state']['别名'])

    def test_separate_people_and_ambiguous_ai_output(self):
        doctor, captain = '李明（医生）', '李明（船长）'
        people = {doctor: {'身份': '医生'}, captain: {'身份': '船长'}}
        self.save(1, {'人物': people, '收支': {doctor+'/船票': 1, captain+'/船票': 2},
                      '关系': {doctor+'/阿宁': '师徒', captain+'/阿宁': '旧友'}})
        state = memory.context(self.root, 2)['state']
        self.assertEqual(state['人物'], people)
        self.assertEqual(len(state['关系']), 2)
        self.assertEqual(sorted(state['余额'].values()), [1, 2])
        data = dict(model='测试', n=2, revision=0, body='李明上船了。')
        reply = {'人物': {'李明': {'出场': '上船'}}, '收支': {'李明/船票': -1},
                 '关系': {'阿宁/李明': '朋友'}, '摘要': '船开了'}
        with patch.object(recorder.editorial, 'model_call', return_value=json.dumps(reply)) as call:
            result = recorder.suggest(self.root, data, {'测试': []}, 10)
            self.assertEqual(call.call_args.args[-1]['章前']['人物'], people)
            self.assertEqual([r['path'] for r in result['rows']], [['摘要']])
            self.assertIn('李明', str(result['warnings']))
        packet = studio.prepare_write(self.root, dict(data, mode='续写'), {'测试': []})[1]
        self.assertIn('同名', str(packet['写前记忆']))

    def test_duplicate_keys_never_silently_disappear(self):
        for group in ['人物', '收支', '伏笔', '关系']:
            raw = '{"' + group + '":{"甲":1,"\\u7532":2}}'
            with self.assertRaisesRegex(ValueError, '重复'):
                studio.dispatch(self.root, dict(op='parse_facts', n=1, text=raw))

    def test_reversed_pair_and_reused_clue(self):
        self.save(1, {'关系': {'甲/乙': '师徒'}, '伏笔': {'钥匙': '已回收'}, '期限': {'钥匙': 1}})
        result = self.save(2, {'关系': {'乙/甲': '旧友'}, '伏笔': {'钥匙': '埋入'}})
        self.assertIn('顺序', str(result['issues']))
        self.assertIn('已回收', str(result['issues']))
        self.assertEqual(memory.context(self.root, 3)['reminders'], [])

    def test_guessed_tag_and_manual_confirmation(self):
        self.save(1, {'人物': {'李明（医生）': {'身份': '医生'}, '李明（船长）': {'身份': '船长'}}})
        data = dict(model='测试', n=2, revision=0, body='李明上船。')
        reply = {'人物': {'李明（医生）': {'出场': '上船'}, '李明（乘客）': {'出场': '上船'}}}
        with patch.object(recorder.editorial, 'model_call', return_value=json.dumps(reply)):
            result = recorder.suggest(self.root, data, {'测试': []}, 10)
        self.assertEqual(len(result['rows']), 1)
        self.assertTrue(result['rows'][0]['manual'])
        self.assertIn('乘客', str(result['warnings']))
        self.assertIn('同名', str(self.save(2, {'认知': {'李明/地址': '知道'}})['issues']))

    def test_voice_concurrency(self):
        item = dict(n=1, op='voice_save', name='李明（船长）', role='玩家', note='简洁', previous=None)
        saved = studio.dispatch(self.root, item)['voices'][0]
        with self.assertRaisesRegex(ValueError, '同名口吻'):
            studio.dispatch(self.root, dict(item, note='温和'))
        studio.dispatch(self.root, dict(item, previous=saved, note='温和'))
        with self.assertRaises(ValueError):
            studio.dispatch(self.root, dict(item, previous=saved, op='voice_delete'))

    def test_polish_exact_passage(self):
        text = '难以言喻。'
        data = dict(model='测试', mode='润色', n=1, body='🌊' + text * 2,
                    selection=text, selectionStart=1 + len(text), polish='减少套话')
        packet = studio.prepare_write(self.root, data, {'测试': []})[1]
        self.assertIn('难以言喻', packet['要求'])
        self.assertEqual(packet['选段起点'], 1 + len(text))
        with self.assertRaises(ValueError):
            studio.prepare_write(self.root, dict(data, selectionStart=2), {'测试': []})
        self.assertFalse(memory.history(self.root, 1))
