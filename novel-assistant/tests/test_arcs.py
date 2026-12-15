import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import archives
import memory
from novel import init
from studio import dispatch


class ArcTest(unittest.TestCase):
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

    def test_transitive_impact_and_old_version(self):
        with memory.database(self.root) as db:
            for n in range(1, 128):
                facts = {8: {'状态': {'船工': '获救'}}, 63: {'前提': {'船工': '获救'}, '认知': {'阿禾/密道': '知道'}},
                         127: {'知情前提': {'阿禾/密道': '知道'}}}.get(n, {})
                memory.record(db, n, {8:'救人。', 63:'收到密报。', 127:'脱险。'}.get(n, '小雨。'), facts)
        change = dict(body='转身离去。', facts={}, revision=8)
        report = self.call('impact', 8, **change)
        self.assertEqual([h['chapter'] for h in report['hits'] if h['causal']], [63, 127])
        self.assertIn('第8章 → 第63章 → 第127章', str(report))
        with memory.database(self.root) as db:
            change['revision'] = memory.record(db, 8, change['body'], {})
        self.assertEqual(report['hits'], self.call('impact', 8, **change)['hits'])

    def test_manual_link_versions_backup_and_remove(self):
        a = self.save(1, {})
        b = self.save(2, {'故事线': '东线', '规则': {'灯': '亮'}})
        self.save(3, {'故事线': '东线', '规则前提': {'灯': '亮'}})
        fields = dict(start=1, end=2, versions=[a, b], note='渡口报恩')
        self.call('cause_save', **fields)
        with self.assertRaisesRegex(ValueError, '因果记录'):
            self.call('cause_save', **fields)
        with self.assertRaisesRegex(ValueError, '早于'):
            self.call('cause_save', start=2, end=1)
        item = next(e['manual'] for e in self.call('ledger')['causes'] if 'manual' in e)
        clone = self.root.parent / '副本'
        archives.recover(Path(archives.backup(self.root)), clone)
        self.assertIn('渡口报恩', str(dispatch(clone, dict(op='ledger', n=1))))
        self.assertNotIn('渡口报恩', str(memory.context(self.root, 3)))
        v = self.call('save', 1, body='离开村庄。', facts={}, revision=a)['revision']
        self.assertIn('待复核', str(self.call('ledger')['causes']))
        self.assertIn('第1章 → 第2章 → 第3章', str(self.call('impact', revision=v, body='离开村庄。', facts={})))
        with self.assertRaisesRegex(ValueError, '版本'):
            self.call('cause_delete', before=item, **fields)
        self.call('cause_delete', before=item, **dict(fields, versions=[v,b]))
        self.assertFalse(self.call('impact', revision=v, body='离开村庄。', facts={})['hits'])

    def test_premise_boundaries(self):
        self.save(1, {'状态': {'灯': '亮'}})
        self.save(2, {'故事线': '支线', '前提': {'灯': '亮'}})
        self.save(3, {'叙事': '回忆', '状态': {'灯': '灭'}})
        self.save(4, {'前提': {'灯': '亮'}, '状态': {'灯': '灭'}})
        self.save(5, {'前提': {'灯': '亮'}})
        self.save(6, {'叙事': '穿越', '前提': {'灯': '灭'}})
        self.assertEqual([(e['start'], e['end']) for e in self.call('ledger')['causes']], [(1,4)])

    def test_growth_keeps_identities_and_history(self):
        self.save(1, {'人物': {'李明（甲）': {'性格':'谨慎'}, '李明（乙）': {'性格':'冲动'}},
                      '别名': {'小甲':'李明（甲）'}, '状态': {'李明/目标':'模糊', '小甲/目标':'回城'}})
        self.save(2, {'叙事':'回忆', '状态': {'小甲/目标':'出海'}})
        self.save(3, {'状态': {'李明（甲）/目标':'寻人', '小甲/能力/潜水':'已掌握'}})
        self.save(4, {'故事线':'东线', '状态': {'小甲/目标':'归乡'}})
        self.save(5, {'叙事':'穿越', '状态': {'小甲/目标':'归乡'}})
        tracks = {(r['name'],r['line']): r['steps'] for r in self.call('ledger')['growth']}
        self.assertEqual(len(tracks), 3)
        self.assertEqual(len(tracks['李明（乙）','主线']), 1)
        steps = tracks['李明（甲）','主线']
        self.assertEqual([s['old'] for s in steps if s['field']=='目标'], [None, None, '回城', None])
        self.assertIn('能力/潜水', str(steps))
        self.assertIsNone(tracks['李明（甲）','东线'][0]['old'])

    def test_digest_snapshots_and_rebuild(self):
        v = self.save(1, {'摘要':'获救', '状态': {'剧情阶段':'初识','阿禾/目标':'归乡'}, '伏笔': {'怀表':'遗失'}})
        self.save(2, {'故事线':'支线'}, '支线原文。')
        self.save(3, {'状态': {'剧情阶段':'重逢'}, '伏笔': {'怀表':'已回收'}})
        self.save(4, {}, '再次登船。')
        self.call('save_volumes', before=[], volumes=[dict(first=1,title='启航'),dict(first=4,title='归来')])
        data = self.call('ledger')['digest']
        self.assertEqual([g['stage'] for g in data], ['初识','未命名阶段','重逢','重逢'])
        self.assertEqual(data[0]['clues'], ['怀表（第1章）'])
        self.assertFalse(data[1]['clues'] or data[2]['clues'])
        self.assertIn('支线原文', data[1]['chapters'][0]['summary'])
        self.assertEqual(data[3]['volume'], '归来')
        self.call('save', body='修改。', facts={}, revision=v)
        self.assertNotIn('获救', str(self.call('ledger')['digest']))

    def test_ambiguous_prerequisite_and_new_source(self):
        self.save(1, {'人物': {p: {'性格':'直率'} for p in ('李明（甲）','李明（乙）')}, '状态': {'李明/目标':'回城'}})
        self.save(2, {'前提': {'李明/目标':'回城'}, '规则前提': {'灯':'亮'}, '状态': {'门':'开'}})
        self.save(3, {'前提': {'门':'开'}})
        self.assertEqual(len(self.call('ledger')['causes']), 1)
        result = self.call('impact', revision=1, body='海风渐起。', facts={'规则': {'灯':'亮'}})
        self.assertIn('第1章 → 第2章 → 第3章', str(result))

    def test_branch_merge_and_reset(self):
        a = self.save(1, {'状态': {'门':'开'}, '伏笔': {'信':'埋入'}})
        self.save(2, {'前提': {'门':'开'}, '状态': {'甲':'入城'}})
        self.save(3, {'前提': {'门':'开'}, '状态': {'乙':'入城'}})
        self.save(4, {'前提': {'甲':'入城','乙':'入城'}})
        self.save(5, {'叙事': '穿越'})
        report = self.call('impact', revision=a, body='门外风起。', facts={})
        self.assertEqual(sorted(h['chapter'] for h in report['hits'] if h['causal']), [2,3,4])
        groups = self.call('ledger')['digest']
        self.assertTrue(groups[0]['clues'])
        self.assertFalse(groups[1]['clues'])

    def test_only_changed_sentences_seed_automatic_paths(self):
        facts = {'规则': {'城门': '开'}}
        a = self.save(1, facts, '下雨。城门开了。')
        self.save(2, {'规则前提': {'城门':'开'}})
        self.assertFalse(self.call('impact', revision=a, facts=facts, body='天晴。城门开了。')['hits'])
        self.assertTrue(self.call('impact', revision=a, facts=facts, body='下雨。')['hits'][0]['causal'])
