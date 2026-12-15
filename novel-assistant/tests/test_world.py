import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
import archives
import continuity
import editorial
import memory
from novel import init
from studio import dispatch, prepare_write


class WorldTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        env = patch.dict(os.environ, NOVEL_SLANG_DIR=tmp.name)
        env.start()
        self.addCleanup(env.stop)
        self.root = Path(tmp.name) / '渡口'
        init(self.root, '通用', '第三人称')

    def call(self, op, n=1, **data):
        return dispatch(self.root, dict(op=op, n=n, **data))

    def save(self, n, facts, body='潮水退了。'):
        return self.call('save', n, revision=0, facts=facts, body=body)

    def test_impact_versions_and_draft(self):
        first = self.save(1, {'规则': {'城门': '打开'}}, '捡到宝剑。')
        self.save(2, {}, '他拔出宝剑。')
        self.save(3, {'规则前提': {'城门': '打开'}, '前提': {'船': '沉没'}})
        self.save(4, {}, '无关的一章。')
        update = dict(revision=first['revision'], body='一无所获。', facts={'规则': {'城门': '关闭'}})
        report = self.call('impact', **update)
        self.assertTrue(report['draft'])
        self.assertEqual([r['chapter'] for r in report['hits']], [3, 2])
        self.assertIn('新增提示', report['hits'][0]['reasons'][0])
        self.assertNotIn('沉没', str(report))
        self.assertEqual(report['hits'][1]['title'], '宝剑')
        self.assertEqual(self.call('load')['revision'], first['revision'])
        saved = self.call('save', **update)
        with self.assertRaises(ValueError):
            self.call('impact', **update)
        prior = self.call('impact', **dict(update, revision=saved['revision']))
        self.assertFalse(prior['draft'])
        self.assertEqual(prior['hits'], report['hits'])

    def test_repair_preview_is_scoped_and_rejects_stale(self):
        self.save(1, {'规则': {'城门': '开'}, '人物': {'阿禾': {'身份': '水手', '性格': '勇敢'}}})
        self.save(2, {'故事线': '西线', '规则': {'城门': '关'}, '人物': {'阿禾': {'身份': '船长'}}})
        self.save(3, {})
        item = next(i for i in self.call('audit')['findings'] if i.get('group') == '人物资料/身份')
        fields = dict(reviewId=item['id'], value='船长')
        preview = self.call('repair_preview', **fields)
        self.assertEqual(preview['facts']['人物']['阿禾'], {'身份': '船长', '性格': '勇敢'})
        self.assertEqual(self.call('load')['facts']['人物']['阿禾']['身份'], '水手')
        with self.assertRaises(ValueError):
            self.call('repair_preview', 3, **fields)
        memory.save(self.root, 2, {'故事线': '西线', '人物': {'阿禾': {'身份': '医生'}}})
        with self.assertRaises(ValueError):
            self.call('repair_preview', **fields)

    def test_repair_uses_single_transaction_and_validates_numbers(self):
        for n, delta in enumerate((10, -3, 5), 1):
            self.save(n, {'故事线': '东线' if n < 3 else '西线', '收支': {'船票': delta}})
        item = next(i for i in self.call('audit')['findings'] if i.get('group') == '收支')
        self.assertIn(('东线', 2, -3), item['sources'])
        patch = self.call('repair_preview', 2, reviewId=item['id'], value='-4')
        self.assertEqual(patch['old'], -3)
        self.assertEqual(patch['facts']['收支']['船票'], -4)
        with self.assertRaises(ValueError):
            self.call('repair_preview', 2, reviewId=item['id'], value='1.5')

    def test_impact_hides_common_pairs_but_keeps_conflicts(self):
        first = self.save(1, {'规则': {'城门': '开'}}, '下雨。铜锁。')
        self.save(2, {}, '下雨。')
        self.save(3, {}, '下雨。铜锁。')
        self.save(4, {'规则前提': {'城门': '开'}}, '下雨。')
        update = dict(revision=first['revision'], body='天晴。', facts={'规则': {'城门': '关'}})
        result = self.call('impact', **update)
        self.assertEqual(result['common'], 1)
        self.assertEqual([(r['chapter'], r['level']) for r in result['hits']], [(4, '冲突'), (3, '字词')])
        self.assertEqual(self.call('impact', showCommon=True, **update)['hits'][-1]['level'], '常见字词')
        self.assertEqual(len(self.call('impact', query='下雨', **update)['hits']), 3)

    def test_impact_numeric_fragments_need_explicit_query(self):
        first = self.save(1, {}, '第9号。')
        self.save(2, {}, '第90号。')
        self.save(3, {}, '第9号。')
        fields = dict(body='新的编号。', facts={}, revision=first['revision'])
        self.assertFalse(self.call('impact', **fields)['hits'])
        self.assertEqual([r['chapter'] for r in self.call('impact', query='第9号', **fields)['hits']], [3])

    def test_impact_numbered_facts_match_whole_numbers(self):
        first = self.save(1, {'规则': {'物品/第9': '阿禾'}})
        self.save(2, {}, '第90号。')
        self.save(3, {}, '第91号，然后是第9号。')
        result = self.call('impact', body=first['body'], revision=first['revision'], facts={})
        self.assertEqual([r['chapter'] for r in result['hits']], [3])

    def test_impact_indirect_person_references(self):
        first = self.save(1, {'人物': {'阿禾': {'身份': '船工'}}})
        self.save(2, {'关系': {'乙/阿禾': '师徒'}})
        self.save(3, {'规则前提': {'物品/铜锁': '阿禾'}})
        self.save(4, {'收支': {'阿禾': 1}, '状态': {'阿禾弟/年龄': '十八'}})
        self.save(5, {'知情前提': {'阿禾/失踪': '知道'}})
        result = self.call('impact', body=first['body'], revision=first['revision'], facts={})
        self.assertEqual([(r['chapter'], r['level']) for r in result['hits']],
                         [(2, '关联记录'), (3, '关联记录'), (5, '关联记录')])

    def test_visuals_are_local_to_line(self):
        self.save(1, {'人物': {'阿禾': {'身份': '船工', '外貌': '长发', '服装': '蓝衣', '标志性道具': '铜锁'}}})
        other = self.save(2, {'故事线': '支线', '人物': {'阿禾': {'服装': '绿衣'}}})
        self.assertEqual(other['state']['人物']['阿禾'], {'身份': '船工', '服装': '绿衣'})
        self.save(3, {'叙事': '回忆', '人物': {'阿禾': {'服装': '白衣'}}})
        main = self.save(4, {})
        self.assertEqual(main['state']['人物']['阿禾']['服装'], '蓝衣')
        self.assertEqual(main['origins']['阿禾']['标志性道具'], 1)
        self.assertFalse(any(r['kind'] == '故事线' for r in self.call('audit')['findings']))

    def test_organize_people_subset_and_recover(self):
        original = {'人物': {'李明': {'身份': '医生'}, '李明远': {'身份': '乘客'}}, '别名': {'老李': '李明'},
                    '认知': {'李明/潮汐': '知道'}, '收支': {'李明/银钱': 5}, '关系': {'李明远/李明': '朋友'},
                    '规则': {'物品/铜锁': '李明'}, '状态': {'李明/能力/游泳': '已掌握'}}
        self.save(1, original, '李明走了。')
        self.save(2, {'人物': {'李明': {'身份': '船长'}}})
        fields = dict(kind='人物', old='李明', new='李明（医生）')
        plan = self.call('organize_preview', **fields)
        self.assertEqual([r['n'] for r in plan['rows']], [1, 2])
        self.assertIn('医生', plan['rows'][0]['summary'])
        self.assertIn('船长', plan['rows'][1]['summary'])
        self.assertEqual(self.call('load')['facts'], original)
        result = self.call('organize_apply', **fields, stamp=plan['stamp'], selected=[1])
        saved = self.call('load')
        self.assertEqual(saved['body'], '李明走了。')
        self.assertEqual(len(saved['history']), 2)
        self.assertEqual(self.call('load', 2)['facts']['人物']['李明']['身份'], '船长')
        self.assertEqual(saved['facts']['别名']['老李'], '李明（医生）')
        self.assertEqual(saved['facts']['认知']['李明（医生）/潮汐'], '知道')
        self.assertEqual(saved['facts']['规则']['物品/铜锁'], '李明（医生）')
        self.assertEqual(saved['facts']['关系']['李明远/李明（医生）'], '朋友')
        self.assertEqual(saved['facts']['状态']['李明（医生）/能力/游泳'], '已掌握')
        self.assertEqual(saved['state']['余额'], {'李明（医生）/银钱': 5})
        clone = self.root.parent / '整理前'
        archives.recover(Path(result['backup']), clone)
        self.assertEqual(dispatch(clone, dict(op='load', n=1))['facts'], original)

    def test_organize_entity_references(self):
        self.save(1, {'地点': '云城', '人物': {'李明': {'所在地': '云城', '标志性道具': '铜锁'}},
                      '规则': {'地点/云城': '开', '物品/铜锁': '李明'}, '伏笔': {'来信': '埋入'}})
        self.save(2, {'规则前提': {'地点/云城': '开'}, '收支': {'李明/铜锁': 1}, '期限': {'来信': 7}})
        for kind, old in [('地点', '云城'), ('物品', '铜锁'), ('伏笔', '来信')]:
            fields = dict(kind=kind, old=old, new=old + '（北）')
            plan = self.call('organize_preview', **fields)
            self.call('organize_apply', **fields, stamp=plan['stamp'], selected=[1, 2])
        first, last = self.call('load')['facts'], self.call('load', 2)['facts']
        self.assertEqual(first['地点'], '云城（北）')
        self.assertEqual(first['人物']['李明'], {'所在地': '云城（北）', '标志性道具': '铜锁（北）'})
        self.assertEqual(last['规则前提'], {'地点/云城（北）': '开'})
        self.assertEqual(last['收支'], {'李明/铜锁（北）': 1})
        self.assertEqual(last['期限'], {'来信（北）': 7})

    def test_organize_standalone_state_and_legacy_names(self):
        self.save(1, {'人物': {'阿禾': {'身份': '船工'}}, '状态': {'阿禾': '在港'}, '收支': {'阿禾': 3},
                      '伏笔': {'A/B': '埋入'}, '地点': ' 云城 ', '规则': {'物品/ 铜锁 ': '完好'}})
        self.save(2, {'前提': {'阿禾': '在港'}, '期限': {'A/B': 3}, '地点': '云城', '收支': {'乙/ 铜锁 ': 1}})
        for kind, old, new in [('人物', '阿禾', '阿禾（船工）'), ('伏笔', 'A/B', '身世'),
                               ('地点', '云城', '旧城'), ('物品', '铜锁', '旧锁')]:
            fields = dict(kind=kind, old=old, new=new)
            plan = self.call('organize_preview', **fields)
            self.assertEqual([r['n'] for r in plan['rows']], [1, 2])
            self.call('organize_apply', **fields, stamp=plan['stamp'], selected=[1, 2])
        first, second = self.call('load')['facts'], self.call('load', 2)['facts']
        self.assertEqual(first['状态'], {'阿禾（船工）': '在港'})
        self.assertEqual(second['前提'], first['状态'])
        self.assertEqual(first['收支'], {'阿禾': 3})
        self.assertEqual(first['地点'], '旧城')
        self.assertEqual(first['规则'], {'物品/旧锁': '完好'})
        self.assertEqual(second['收支'], {'乙/旧锁': 1})
        self.assertEqual(second['期限'], {'身世': 3})

    def test_organize_blocks_empty_tags_and_existing_state(self):
        self.save(1, {'人物': {'甲': {'身份': '医生'}}})
        self.save(2, {'前提': {'乙': '在港'}})
        for target in ('乙', '李明（ ）', '李明 （医生）', '李明（ 医生）'):
            with self.assertRaises(ValueError):
                self.call('organize_preview', kind='人物', old='甲', new=target)

    def test_organize_rejects_target_in_item_or_alias(self):
        self.save(1, {'人物': {'甲': {'身份': '水手'}}, '别名': {'小甲': '甲'}})
        self.save(2, {'规则前提': {'物品/铜锁': '乙'}, '规则': {'物品/船票': '丙'}})
        for target in ('乙', '丙', '小甲（船长）'):
            with self.assertRaisesRegex(ValueError, '已有记录'):
                self.call('organize_preview', kind='人物', old='甲', new=target)

    def test_organize_rejects_stale_collision_and_failed_batch(self):
        self.save(1, {'人物': {'甲': {'身份': '医生'}, '乙': {'身份': '船长'}}})
        self.save(2, {'认知': {'甲/潮汐': '知道'}})
        with self.assertRaises(ValueError):
            self.call('organize_preview', kind='人物', old='甲', new='乙')
        fields = dict(kind='人物', old='甲', new='丙')
        plan = self.call('organize_preview', **fields)
        fields.update(stamp=plan['stamp'], selected=[1, 2])
        for method in ('archives.pack', 'memory.publish_memory'):
            with patch(method, side_effect=OSError('磁盘已满')), self.assertRaises(OSError):
                self.call('organize_apply', **fields)
            self.assertEqual(len(self.call('load')['history']), 1)
            self.assertEqual(len(self.call('load', 2)['history']), 1)
        disk = self.root / '正文卷/第1章.md'
        old = disk.read_bytes()
        disk.write_text('外部编辑。', encoding='utf8')
        with self.assertRaisesRegex(ValueError, '外部修改'):
            self.call('organize_apply', **fields)
        disk.write_bytes(old)
        self.save(3, {})
        with self.assertRaisesRegex(ValueError, '重新预览'):
            self.call('organize_apply', **fields)

    def test_dates_and_rewrite(self):
        original = self.save(1, {'日期': '2008-02-28', '人物': {'甲': {'生日': '1992-03-01', '身份': '船工'}}})
        self.assertEqual(original['ages'], {'甲': 15})
        self.save(2, {'日期': '1999-01-01', '叙事': '回忆'})
        third = self.save(3, {'相隔天数': 2, '人物': {'甲': {'年龄': 16, '经历': '出海'}}})
        self.assertEqual(third['issues'], [])
        self.assertEqual(third['date'], '2008-03-01')
        self.assertEqual(third['origins']['甲']['身份'], 1)
        self.assertEqual(third['dates'][-1]['previous'], 1)
        memory.save(self.root, 1, dict(original['facts'], 日期='2008-02-27'))
        self.assertEqual(self.call('load', 3)['date'], '2008-02-29')
        self.assertIn('15岁', self.call('audit')['findings'][0]['message'])
        memory.save(self.root, 1, restore=original['revision'])
        self.assertEqual(self.call('audit')['findings'], [])
        self.assertTrue(self.save(4, {'日期': '2007'})['issues'])

    def test_fuzzy_and_travel(self):
        self.save(1, {'日期': '2021-01-02', '人物': {'甲': {'生日': '2000'}}})
        self.assertEqual(self.save(2, {'日期': '2010-01-01', '叙事': '穿越'})['issues'], [])
        self.assertEqual(self.save(3, {'相隔天数': 1})['date'], '2010-01-02')
        fourth = self.save(4, {'日期': '2011', '时间': '某日黄昏'})
        self.assertEqual(fourth['ages'], {})
        self.assertIn('无法推算', self.call('world', 5, facts={'相隔天数': 3})['issues'][0])

    def test_no_future_and_no_draft_writes(self):
        self.save(1, {'人物': {'甲': {'性格': '谨慎'}}, '收支': {'旧宅': 1}})
        self.save(2, {'人物': {'甲': {'秘密': '藏金'}}, '收支': {'旧宅': -1}})
        self.save(3, {'规则': {'龙宫': '浮空'}, '日期': '2050'})
        before = self.call('world', 2, facts={'收支': {'旧宅': 1}})
        self.assertEqual(before['state']['余额']['旧宅'], 2)
        self.assertEqual(self.call('load', 2)['state']['余额']['旧宅'], 0)
        packet = prepare_write(self.root, dict(n=2, mode='续写', model='本机'), {'本机': []})[1]
        for word in ('藏金', '浮空', '2050'):
            self.assertNotIn(word, str(before))
            self.assertNotIn(word, str(packet))
        self.assertIn('谨慎', str(packet))
        self.assertEqual(len(memory.history(self.root, 2)), 1)

    def test_conflicts_pending_and_recovery(self):
        self.save(1, {'人物': {'甲': {'生死': '死亡'}}, '认知': {'乙/信': '未知'}, '规则': {'渡口': '封闭'},
                      '伏笔': {'信': '埋入', '船': '埋入'}, '收支': {'票': 1}})
        self.save(2, {'人物': {'甲': {'出场': '登船'}}, '知情前提': {'乙/信': '已知', '丙/信': '已知'},
                      '认知': {'乙/信': '已知'}, '规则前提': {'渡口': '开放'}, '伏笔': {'船': '已回收'}, '收支': {'票': -2}})
        results = self.call('audit')['findings']
        self.assertEqual(len(results), 6)
        self.assertEqual([r['kind'] for r in results if r['conflict']], ['认知', '规则'])
        dest = self.root.parent / '分支'
        editorial.branch(self.root, 1, dest)
        self.assertEqual(memory.context(dest, 2)['state']['规则']['渡口'], '封闭')
        self.assertEqual(continuity.audit(dest)['chapters'], 1)
        clone = self.root.parent / '恢复'
        archives.recover(Path(archives.backup(self.root)), clone)
        self.assertEqual(continuity.audit(clone)['findings'], results)

    def test_audit_exposes_shared_records_across_storylines(self):
        self.save(1, {'故事线': '东线', '规则': {'城门': '开放'},
                      '人物': {'阿禾': {'年龄': 20, '所在地': '海边', '性格': '谨慎'}},
                      '关系': {'阿禾/阿宁': '信任'}, '伏笔': {'铜钥匙': '埋入'},
                      '收支': {'阿禾/银钱': 10}})
        self.save(2, {'故事线': '西线', '规则': {'城门': '封闭'},
                      '人物': {'阿禾': {'年龄': 17, '所在地': '山谷', '性格': '谨慎'}},
                      '关系': {'阿禾/阿宁': '敌对'}, '伏笔': {'铜钥匙': '已回收'},
                      '收支': {'阿禾/银钱': -3}})
        result = self.call('audit')
        self.assertEqual(result['storylines'], 2)
        cross_line = [item for item in result['findings'] if item['kind'] == '故事线']
        self.assertEqual(len(cross_line), 4)
        self.assertTrue(any('城门' in item['message'] and '东线' in item['message'] and
                            '西线' in item['message'] for item in cross_line))
        self.assertTrue(any('银钱' in item['message'] and '累计' in item['message'] for item in cross_line))
        self.assertTrue(all(not item['conflict'] for item in cross_line))

    def test_storyline_audit_decision_follows_backup_and_resets_when_source_changes(self):
        self.save(1, {'故事线': '东线', '规则': {'城门': '半开'}})
        self.save(2, {'故事线': '西线', '规则': {'城门': '关闭'}})
        finding = next(item for item in self.call('audit')['findings'] if item['kind'] == '故事线')
        self.assertIsNone(finding['review'])
        self.call('audit_review', reviewId=finding['id'], decision='shared')
        self.assertEqual(next(item for item in self.call('audit')['findings']
                              if item['id'] == finding['id'])['review'], 'shared')
        self.call('audit_review', reviewId=finding['id'], decision='pending')
        self.assertIsNone(next(item for item in self.call('audit')['findings']
                               if item['id'] == finding['id'])['review'])
        self.call('audit_review', reviewId=finding['id'], decision='shared')

        backup = Path(archives.backup(self.root))
        clone = self.root.parent / '恢复审查标记'
        archives.recover(backup, clone)
        restored = continuity.audit(clone)['findings']
        self.assertEqual(next(item for item in restored if item['id'] == finding['id'])['review'], 'shared')
        dispatch(clone, dict(op='audit_review', n=1, reviewId=finding['id'], decision='split'))
        self.assertEqual(next(item for item in continuity.audit(clone)['findings']
                              if item['id'] == finding['id'])['review'], 'split')

        self.save(3, {'故事线': '东线', '规则': {'城门': '洞开'}})
        changed = next(item for item in self.call('audit')['findings'] if item['kind'] == '故事线')
        self.assertNotEqual(changed['id'], finding['id'])
        self.assertIsNone(changed['review'])
        with self.assertRaises(ValueError):
            self.call('audit_review', reviewId=finding['id'], decision='shared')

    def test_storyline_audit_decisions_are_scoped_to_each_book(self):
        self.save(1, {'故事线': '东线', '关系': {'阿禾/阿宁': '信任'}})
        self.save(2, {'故事线': '西线', '关系': {'阿禾/阿宁': '敌对'}})
        first = next(item for item in self.call('audit')['findings'] if item['kind'] == '故事线')
        self.call('audit_review', reviewId=first['id'], decision='shared')

        other = self.root.parent / '另一本书'
        init(other, '通用', '第三人称')
        memory.save(other, 1, {'故事线': '东线', '关系': {'阿禾/阿宁': '信任'}},
                    body='东线。', revision=0)
        memory.save(other, 2, {'故事线': '西线', '关系': {'阿禾/阿宁': '敌对'}},
                    body='西线。', revision=0)
        second = next(item for item in dispatch(other, dict(op='audit', n=1))['findings']
                      if item['kind'] == '故事线')
        self.assertEqual(second['id'], first['id'])
        self.assertIsNone(second['review'])

    def test_audit_does_not_flag_matching_facts_on_other_storylines(self):
        self.save(1, {'故事线': '东线', '规则': {'城门': '开放'},
                      '状态': {'阿禾/目标': '寻找钥匙', '阿禾/能力/读心': '已掌握'},
                      '前提': {'阿禾/能力/读心': '已掌握'},
                      '人物': {'阿禾': {'性格': '谨慎'}}})
        self.save(2, {'故事线': '西线', '规则': {'城门': '开放'},
                      '状态': {'阿禾/目标': '救出妹妹', '阿禾/能力/读心': '已失去'},
                      '前提': {'阿禾/能力/读心': '已失去'},
                      '人物': {'阿禾': {'性格': '勇敢'}}})
        result = self.call('audit')
        cross_line = [item for item in result['findings'] if item['kind'] == '故事线']
        self.assertEqual(len(cross_line), 2)
        self.assertTrue(any('阿禾' in item['message'] and '性格' in item['message'] for item in cross_line))
        self.assertTrue(any('阿禾/目标' in item['message'] and '救出妹妹' in item['message'] for item in cross_line))

    def test_audit_ignores_storyline_specific_birthdays(self):
        self.save(1, {'故事线': '东线',
                      '人物': {'阿禾': {'生日': '1990-01-01'}}})
        self.save(2, {'故事线': '西线',
                      '人物': {'阿禾': {'生日': '1991-01-01'}}})
        self.save(3, {'故事线': '东线',
                      '人物': {'阿禾': {'生日': '1992-01-01'}}})
        result = self.call('audit')
        self.assertEqual(result['storylines'], 2)
        self.assertFalse(any(item['kind'] == '故事线' and '生日' in item['message']
                             for item in result['findings']))
        self.assertTrue(any(item['kind'] == '生日' and item['conflict']
                            for item in result['findings']))

    def test_audit_limits_long_cross_line_labels(self):
        key, value = '目标' * 400, '谜底' * 400
        self.save(1, {'故事线': '东线', '状态': {key: value}})
        self.save(2, {'故事线': '西线', '状态': {key: value + '结束'}})
        finding = next(item for item in self.call('audit')['findings'] if item['kind'] == '故事线')
        self.assertLess(len(finding['message']), 600)
        self.assertIn('…', finding['message'])

    def test_years_and_cli(self):
        self.call('year_save', bookYear=2021)
        self.save(1, {'日期': '2008-12-31'})
        self.save(2, {'相隔天数': 1}, '打开微信。')
        self.assertEqual(self.call('slang', 2)['year'], 2009)
        self.assertEqual(self.call('check', 2, body='微信', facts={'日期': '2023'})['era']['hits'], [])
        self.assertEqual(self.call('check', 2, body='微信')['era']['year'], 2009)
        cmd = [sys.executable, '-X', 'utf8', str(ROOT/'scripts/novel.py'), 'audit', str(self.root)]
        self.assertEqual(json.loads(subprocess.check_output(cmd))['findings'][0]['title'], '微信')
        self.call('year_save', 2, chapterYear=2012)
        self.assertEqual([r['kind'] for r in self.call('audit')['findings']], ['时间'])

    def test_reject_invalid(self):
        for facts in [{'日期': '2005-02-29'}, {'日期': '2010', '相隔天数': 1}, {'相隔天数': False},
                      {'人物': {'甲': {'生日': '2000-13-20'}}}, {'人物': {'甲': {'年龄': True}}},
                      {'规则': {'': '未知'}}, {'规则前提': {'a': 0}}, {'叙事': '任意'}]:
            with self.assertRaises(ValueError):
                self.call('world', facts=facts)
        self.assertFalse(memory.history(self.root, 1))

    def test_batch_is_atomic_and_notes_are_reference_only(self):
        pack = json.loads((ROOT/'era-packs/era-life.json').read_text(encoding='utf8'))
        self.call('era_import', pack=pack)
        self.assertEqual(self.call('era_export', name=pack['name']), pack)
        row = dict(title='渡轮', year=1995, event='开航', source='虚构资料')
        note = dict(row, title='船票', note='当地每张五元')
        self.call('era_batch', items=[row, note], version=0)
        for items, v in [([row], 0), ([row, row], 1), ([row, dict(note, year=-1)], 1)]:
            with self.assertRaises(ValueError):
                self.call('era_batch', items=items, version=v)
        self.assertEqual(self.call('era_export', name='本书采集')['items'], [row, note])
        self.call('year_save', bookYear=1990)
        self.assertEqual([h['title'] for h in self.call('check', body='渡轮船票')['era']['hits']], ['渡轮'])
