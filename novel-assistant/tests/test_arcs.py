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

    def test_convergence_requires_distinct_lines_and_tracks_source_versions(self):
        self.save(1, {'故事线': '东线', '摘要': '离开村庄'})
        east = self.save(2, {'故事线': '东线', '摘要': '拿到密信'})
        third = self.save(3, {'故事线': '东线', '摘要': '赶往港口'})
        west = self.save(4, {'故事线': '西线', '摘要': '找到旧地图'})
        fields = dict(title='港口会师', target=8, target_line='主线', note='密信与地图需同时送达。',
                      sources=[dict(chapter=2, version=east), dict(chapter=4, version=west)])
        saved = self.call('convergence_save', **fields)
        item = self.call('ledger')['convergence'][0]
        self.assertFalse(item['stale'])
        self.assertEqual([source['line'] for source in item['sources']], ['东线', '西线'])
        self.assertNotIn('港口会师', str(memory.context(self.root, 8)))
        with self.assertRaisesRegex(ValueError, '不同故事线'):
            self.call('convergence_save', **dict(fields, sources=[dict(chapter=2, version=east), dict(chapter=3, version=third)]))
        changed = self.call('save', 4, facts={'故事线': '西线', '摘要': '找到地图'}, body='海风渐起。', revision=west)
        self.assertTrue(self.call('ledger')['convergence'][0]['stale'])
        with self.assertRaisesRegex(ValueError, '来源章节版本'):
            self.call('convergence_save', **fields)
        fields['sources'][1]['version'] = changed['revision']
        item = self.call('ledger')['convergence'][0]
        self.call('convergence_save', id=item['id'], rev=item['rev'],
                  before={k:item[k] for k in ('title','target','target_line','note','sources')}, **fields)
        item = self.call('ledger')['convergence'][0]
        self.assertFalse(item['stale'])
        backup = self.root.parent / '汇合恢复'
        archives.recover(Path(archives.backup(self.root)), backup)
        self.assertEqual(dispatch(backup, dict(op='ledger', n=1))['convergence'][0]['title'], '港口会师')
        self.call('convergence_delete', id=item['id'], rev=item['rev'],
                  before={k:item[k] for k in ('title','target','target_line','note','sources')})
        self.assertFalse(self.call('ledger')['convergence'])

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

    def test_trial_replays_later_premises_without_writing(self):
        facts = {'规则': {'渡符': '一人'}, '状态': {'阿禾/能力/渡河': '已掌握'}, '收支': {'渡符': 1}}
        rev = self.save(1, facts)
        self.save(2, {'规则前提': {'渡符': '一人'}, '前提': {'阿禾/能力/渡河': '已掌握'}, '收支': {'渡符': -1}})
        self.save(3, {'故事线': '西线', '规则前提': {'渡符': '两人'}})
        trial = self.call('rule_simulate', facts={'规则': {'渡符': '两人'}, '状态': {'阿禾/能力/渡河': '已失去'}})
        self.assertEqual(trial['affected'], [2, 3])
        self.assertEqual([item['chapter'] for item in trial['resolved']], [3])
        self.assertEqual({item['key'] for item in trial['changes']}, {'渡符', '阿禾/能力/渡河'})
        self.assertEqual(len(trial['added']), 3)
        self.assertEqual(self.call('load')['revision'], rev)
        self.assertFalse(self.call('rule_simulate', facts=facts)['changes'])

    def test_compression_boundaries(self):
        import memory_compress as compress
        self.save(1, {'摘要': '前卷秘密'})
        self.save(2, {'摘要': '相识', '状态': {'剧情阶段': '相识'}})
        self.save(3, {'故事线': '西线', '摘要': '西线秘密'})
        self.save(4, {'状态': {'剧情阶段': '出海'}, '长篇记忆': [dict(范围='本卷', 名称='旧事', 内容='上船', 操作='保留')]}, '风起。隐藏原文')
        self.save(5, {'摘要': '后文秘密'})
        self.call('save_volumes', before=[], volumes=[dict(first=2,title='渡口')])
        def packet(scope, start=None, end=None):
            return compress.build_materials(self.root, 5, scope, '主线', start, end)
        stage = packet('阶段')[0]
        self.assertIn('风起。', str(stage))
        self.assertNotIn('隐藏原文', str(stage))
        self.assertEqual([r['章号'] for r in stage['章节记录']], [4])
        volume = packet('本卷')[0]
        self.assertEqual([r['章号'] for r in volume['章节记录']], [2, 4])
        self.assertNotIn('秘密', str(volume))
        self.assertIn('本卷记忆变更', str(packet('全书')[0]))
        self.assertNotIn('上船', str(packet('全书', 2, 3)[0]))
        self.assertEqual(packet('全书')[2], 4)
        with patch.object(compress, 'MAX_MATERIAL', 350):
            material, span, _, truncated = packet('全书')
            self.assertTrue(truncated)
            self.assertEqual(span[-1], 4)
            self.assertLessEqual(len(compress.recall.encoded(material)), 350)
        with patch.object(compress, 'MAX_MATERIAL', 10), self.assertRaises(ValueError):
            packet('本卷')

    def test_cause_graph_depths_and_bidirectional_trace(self):
        import story_arcs
        self.save(1, {'摘要': '得船票', '状态': {'船票': '在手'}})
        self.save(2, {'摘要': '登船', '前提': {'船票': '在手'}, '状态': {'登船': '成功'}})
        self.save(3, {'摘要': '遇风浪', '前提': {'登船': '成功'}})
        rev1 = self.call('load', 1)['revision']
        rev3 = self.call('load', 3)['revision']
        self.call('cause_save', start=1, end=3, note='假船票引出风波', before=None, versions=[rev1, rev3])
        ledger = self.call('ledger')
        graph = ledger['cause_graph']
        depths = {node['n']: node['depth'] for node in graph['nodes']}
        self.assertEqual(depths, {1: 0, 2: 1, 3: 2})
        self.assertEqual(len(graph['edges']), 3)
        mid = story_arcs.trace_causes(ledger['causes'], 2)
        self.assertEqual(mid['upstream'], [1])
        self.assertEqual(mid['downstream'], [3])
        end = story_arcs.trace_causes(ledger['causes'], 3)
        self.assertEqual(end['upstream'], [1, 2])
        self.assertEqual(end['downstream'], [])

