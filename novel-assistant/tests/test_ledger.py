import os
import sqlite3
from contextlib import closing
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import archives
from novel import init
from studio import dispatch


class LedgerTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        env = patch.dict(os.environ, NOVEL_SLANG_DIR=tmp.name)
        env.start()
        self.addCleanup(env.stop)
        self.root = Path(tmp.name) / '潮汐'
        init(self.root, '通用', '第三人称')

    def call(self, op, n=1, **fields):
        return dispatch(self.root, dict(op=op, n=n, **fields))

    def save(self, n, facts, body='海风渐起。'):
        return self.call('save', n, facts=facts, revision=0, body=body)['revision']

    def test_split_each_end_profile_balance_and_restore(self):
        original = {'人物': {'李明': {'身份': '船长', '经历': '学医'}}, '关系': {'李明/李明': '表亲'},
                    '收支': {'李明/铜钱': 5}, '规则': {'物品/印章': '李明'}, '别名': {'老李': '李明'}}
        rev = self.save(1, original)
        fields = dict(old='李明', revision=rev, mode='split')
        rows = self.call('ledger_slots', **fields)['slots']
        fields['choices'] = ['医生' if r['side'] or r['path'][-1] == '经历' else '船长' for r in rows]
        plan = self.call('ledger_preview', **fields)
        self.assertEqual(self.call('load')['facts'], original)
        result = self.call('ledger_apply', stamp=plan['stamp'], **fields)
        data = self.call('load')
        self.assertEqual(data['body'], '海风渐起。')
        facts = data['facts']
        self.assertEqual(facts['人物']['李明（医生）'], {'经历': '学医'})
        self.assertEqual(facts['关系'], {'李明（船长）/李明（医生）': '表亲'})
        self.assertEqual(facts['收支'], {'李明（船长）/铜钱': 5})
        self.assertEqual(facts['规则']['物品/印章'], '李明（船长）')
        self.assertEqual(facts['别名']['老李'], '李明（船长）')
        clone = self.root.parent / '恢复'
        archives.recover(Path(result['backup']), clone)
        self.assertEqual(dispatch(clone, dict(op='load', n=1))['facts'], original)
        with self.assertRaisesRegex(ValueError, '已变化'):
            self.call('ledger_apply', stamp=plan['stamp'], **fields)

    def test_split_collision_and_partial(self):
        rev = self.save(1, {'人物': {'李明': {'身份': '医生'}, '李明（船长）': {'身份': '水手'}}, '认知': {'李明/潮汐': '知道'}})
        fields = dict(old='李明', revision=rev, mode='split', choices=['船长', ''])
        with self.assertRaisesRegex(ValueError, '已有'):
            self.call('ledger_preview', **fields)
        fields['choices'] = ['', '船长']
        plan = self.call('ledger_preview', **fields)
        self.call('ledger_apply', stamp=plan['stamp'], **fields)
        self.assertIn('李明', self.call('load')['facts']['人物'])
        self.assertEqual(self.call('load')['facts']['认知'], {'李明（船长）/潮汐': '知道'})

    def test_source_saved_by_version_and_backup(self):
        rev = self.save(1, {'人物': {'甲': {'身份': '船工'}}}, '🌧船工。船工。')
        fields = dict(revision=rev, path=['人物', '甲', '身份'])
        self.assertIsNone(self.call('ledger_source', **fields)['pin'])
        with closing(sqlite3.connect(self.root / '.novel/story.db')) as db:
            self.assertIsNone(db.execute("SELECT name FROM sqlite_master WHERE name='source_pins'").fetchone())
        with self.assertRaises(ValueError):
            self.call('ledger_pin', **fields, start=4, stop=6, quote='错误')
        self.call('ledger_pin', **fields, start=4, stop=6, quote='船工')
        self.assertTrue(self.call('ledger')['records'][0]['pinned'])
        clone = self.root.parent / '恢复'
        archives.recover(Path(archives.backup(self.root)), clone)
        self.assertEqual(dispatch(clone, dict(op='ledger_source', n=1, **fields))['pin'], [4, 6])
        self.call('save', revision=rev, facts=self.call('load')['facts'], body='船工出门。')
        self.assertFalse(self.call('ledger')['records'][0]['pinned'])
        with self.assertRaisesRegex(ValueError, '已变化'):
            self.call('ledger_source', **fields)

    def test_items_and_identity(self):
        self.save(1, {'人物': {'阿禾': {'身份': '船工'}, '阿宁': {'身份': '医生'}}, '别名': {'宁儿': '阿宁'},
                      '认知': {'阿宁/密信': '知道'}, '关系': {'阿禾/阿宁': '前世'}, '规则': {'物品/玉佩': '阿禾'}})
        self.save(2, {'规则前提': {'物品/玉佩': '阿禾'}, '规则': {'物品/玉佩': '阿宁'}})
        self.save(3, {'规则前提': {'物品/玉佩': '阿禾'}}, '阿禾又从怀里掏出玉佩。')
        self.save(4, {'叙事': '回忆'}, '阿禾拿出玉佩。')
        data = self.call('ledger')
        self.assertEqual(len(data['links']), 4)
        self.assertEqual(data['aliases']['宁儿'], '阿宁')
        self.assertEqual(data['items'][0]['current'], '阿宁')
        self.assertEqual([r['previous'] for r in data['items'][0]['history']], ['', '阿禾', '阿宁'])
        self.assertEqual([r['n'] for r in data['issues'] if '原文提及' in r['message']], [3])
        self.assertTrue(any(r['kind'] == '冲突' for r in data['issues']))
        self.assertNotIn('阿禾/密信', self.call('load', 4)['state']['认知'])

    def test_clue_deadlines_and_reopen(self):
        self.save(1, {'伏笔': {'甲': '埋入', '乙': '埋入', '丙': '埋入', '丁': '埋入', '戊': '埋入'},
                      '期限': {'甲': 2, '乙': 2, '丙': 2, '丁': 3, '戊': 4, '孤立': 9}})
        self.save(2, {'伏笔': {'乙': '已回收', '丙': '已回收'}})
        self.save(3, {'伏笔': {'丙': '埋入'}})
        rows = self.call('ledger')['clues']
        self.assertEqual({c['name']: c['status'] for c in rows}, {'甲': '已逾期', '乙': '已回收', '丙': '未设期限',
                         '丁': '本章到期', '戊': '待回收', '孤立': '缺少埋入'})
        self.assertEqual(next(c['first'] for c in rows if c['name'] == '丙'), 3)
        self.assertIsNone(next(c['due'] for c in rows if c['name'] == '乙'))

    def test_hint_skips_ambiguous_names_and_other_lines(self):
        self.assertEqual(self.call('ledger')['records'], [])
        self.save(1, {'人物': {p: {'身份': '船工'} for p in ('小宁', '宁', '阿禾', '宁（乙）')},
                      '规则': {'物品/玉佩': '阿禾', '物品/铜锁': '阿禾', '物品/铜锁（甲）': '阿禾'}})
        self.save(2, {'故事线': '东线'}, '小宁取出玉佩。')
        body = '🌧宁拿出玉佩。小宁举起铜锁。小宁握着玉佩。'
        self.save(3, {}, body)
        self.save(4, {'规则': {'物品/玉佩': '小宁'}}, '小宁握着玉佩。')
        hints = [i for i in self.call('ledger')['issues'] if 'span' in i]
        self.assertEqual([i['n'] for i in hints], [3])
        self.assertEqual(body[slice(*hints[0]['span'])], '小宁握着玉佩')

    def test_preview_later_chapters_and_protect_category(self):
        rev = self.save(1, {'规则': {'物品/玉佩': '阿禾'}})
        self.save(2, {'规则前提': {'物品/玉佩': '阿禾'}})
        fields = dict(mode='repair', revision=rev, path=['规则', '物品/玉佩'], value='阿宁')
        with self.assertRaisesRegex(ValueError, '分类前缀'):
            self.call('ledger_preview', key='玉佩', **fields)
        self.assertIn('第2章', str(self.call('ledger_preview', **fields)['warnings']))
        self.assertEqual(self.call('load')['facts']['规则']['物品/玉佩'], '阿禾')

    def test_repair_stale_and_missing(self):
        rev = self.save(1, {'人物': {'甲': {'身份': '船工'}, '乙': {'身份': '医生'}}, '关系': {'甲/丙': '师徒'}})
        self.assertIn('失效关联', str(self.call('ledger')['issues']))
        fields = dict(mode='repair', revision=rev, path=['关系', '甲/丙'], key='甲/乙', value='同门')
        plan = self.call('ledger_preview', **fields)
        self.save(2, {})
        with self.assertRaisesRegex(ValueError, '重新预览'):
            self.call('ledger_apply', **fields, stamp=plan['stamp'])
        plan = self.call('ledger_preview', **fields)
        with patch('archives.pack', side_effect=OSError('磁盘已满')), self.assertRaises(OSError):
            self.call('ledger_apply', **fields, stamp=plan['stamp'])
        self.assertIn('甲/丙', self.call('load')['facts']['关系'])
        self.call('ledger_apply', **fields, stamp=plan['stamp'])
        self.assertEqual(self.call('load')['facts']['关系'], {'甲/乙': '同门'})
        self.assertEqual([i['kind'] for i in self.call('ledger')['issues']], ['遗漏'])

    def test_clue_full_lifecycle_abandoned_and_dormant(self):
        self.save(1, {'伏笔': {'密信': '埋入', '旧约': '埋入', '空谈': '已废弃'}, '期限': {'密信': 6, '旧约': 3}})
        self.save(2, {'伏笔': {'密信': '暗示', '旧约': '已废弃'}})
        self.save(3, {'伏笔': {'密信': '强化'}})
        self.save(4, {'伏笔': {'密信': '揭晓', '旧约': '埋入'}})
        self.save(5, {'摘要': '平静过渡'}, '这一章提到密信。')
        data = self.call('ledger')
        by_name = {c['name']: c for c in data['clues']}
        self.assertEqual([s['stage'] for s in by_name['密信']['stages']], ['埋入', '暗示', '强化', '揭晓'])
        self.assertEqual(by_name['密信']['stage'], '揭晓')
        self.assertEqual(by_name['密信']['status'], '待回收')
        self.assertEqual(by_name['密信']['dormant'], 1)
        self.assertEqual(by_name['旧约']['status'], '未设期限')
        self.assertEqual(by_name['旧约']['first'], 4)
        self.assertEqual(by_name['空谈']['status'], '已废弃')
        self.assertTrue(by_name['空谈']['closed'])
        self.assertEqual(by_name['空谈']['dormant'], 0)
        self.assertTrue(any('废弃前没有埋入记录' in i['message'] for i in data['issues']))
        self.save(6, {'伏笔': {'密信': '已回收', '旧约': '已废弃'}})
        audit_msgs = [f['message'] for f in self.call('audit')['findings']]
        self.assertFalse(any('旧约 尚未回收' in m for m in audit_msgs))
        self.assertEqual(self.call('load', 6)['reminders'], [])
        quality = self.call('quality')
        q_clues = {c['name']: c for c in quality['clues']}
        self.assertEqual(q_clues['密信']['status'], '已回收')
        self.assertEqual(q_clues['旧约']['status'], '已废弃')
        scene_mid = self.call('craft_scene', 6, facts={}, body='密信和旧约。')
        self.assertTrue(any('下一步可推进至已回收' in c['note'] for c in scene_mid['clues']))
        scene_after = self.call('craft_scene', 7, facts={}, body='密信和旧约。')
        self.assertEqual(scene_after['clues'], [])
