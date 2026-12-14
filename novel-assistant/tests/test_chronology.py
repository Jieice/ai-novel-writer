import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import memory
from novel import init
import studio
import world


def replay(*chapters):
    return memory.replay(dict(n=n, facts=json.dumps(f)) for n, f in enumerate(chapters, 1))


class ChronologyTest(unittest.TestCase):
    def test_lines_flashbacks_and_travel(self):
        report = replay({'日期': '2000-02-28'}, {'故事线': '海上', '日期': '2010-01-01'},
                        {'故事线': '海上', '叙事': '回忆', '日期': '1980'}, {'相隔天数': 1},
                        {'故事线': '海上', '相隔天数': 2}, {'故事线': '海上', '叙事': '穿越', '日期': '1800-01-01'},
                        {'故事线': '海上', '相隔天数': 1})
        self.assertEqual(report['issues'], [])
        self.assertEqual(report['mainDate'], '2000-02-29')
        self.assertEqual(report['date'], '1800-01-02')
        self.assertEqual(report['dates'][4]['previous'], 2)
        self.assertEqual(report['dates'][4]['date'], '2010-01-03')

    def test_season_and_time(self):
        winter = {'日期': '2020-12-31', '季节': '冬', '地点': '古城', '时刻': '16:00'}
        self.assertIn('季节', str(replay(winter, {'相隔天数': 2, '季节': '夏', '地点': '古城'})['issues']))
        self.assertFalse(replay(winter, {'相隔天数': 2, '季节': '夏', '地点': '南岛'})['issues'])
        self.assertIn('早于', str(replay(winter, {'相隔天数': 0, '时刻': '09:00'})['issues']))
        self.assertFalse(replay(winter, {'相隔天数': 0, '时刻': '09:00', '叙事': '回忆'})['issues'])

    def test_birth_unknown_and_time_jump(self):
        first = {'日期': '2000', '人物': {'甲': {'年龄': 12}}}
        self.assertIn('年龄', str(replay(first, {'日期': '2010', '人物': {'甲': {'年龄': 13}}})['issues']))
        for years in (21, 22, 23):
            self.assertFalse(replay(first, {'日期': '2010', '人物': {'甲': {'年龄': years}}})['issues'])
        self.assertFalse(replay(first, {'叙事': '穿越', '日期': '2099'},
                                {'日期': '2100', '人物': {'甲': {'年龄': 13}}})['issues'])

    def test_death_is_not_undone_by_flashback(self):
        dead = {'人物': {'甲': {'生死': '死亡'}}}
        past = {'叙事': '回忆', '人物': {'甲': {'生死': '在世', '出场': '旧事'}}}
        live = {'人物': {'甲': {'出场': '回家'}}}
        self.assertIn('第1章已死亡', str(replay(dead, past, live)['issues']))
        self.assertFalse(replay(dead, past, {'人物': {'甲': {'生死': '复活'}}}, live)['issues'])
        self.assertFalse(replay(dead, dict(live, 故事线='前传'))['issues'])
        self.assertIn('复活', str(replay({'人物': {'甲': {'生死': '在世'}}},
                                      {'人物': {'甲': {'生死': '复活'}}})['issues']))

    def test_transit_uses_precise_person_and_time(self):
        a = {'日期': '2020-01-01', '时刻': '22:30', '人物': {'李明（甲）': {'所在地': '北城'}}}
        b = {'相隔天数': 1, '时刻': '01:15', '人物': {'李明（甲）': {'所在地': '南城', '最短路程小时': 3}}}
        self.assertIn('北城', str(replay(a, b)['issues']))
        self.assertFalse(replay(a, dict(b, 时刻='01:30'))['issues'])
        self.assertFalse(replay(a, dict(b, 人物={'李明（乙）': {'所在地': '南城'}}))['issues'])
        self.assertFalse(replay(a, dict(b, 叙事='穿越'))['issues'])

    def test_causal_order(self):
        need = {'前提': {'阿禾/能力/读心': '已掌握'}}
        gain = {'状态': {'阿禾/能力/读心': '已掌握'}}
        self.assertIn('因果', str(replay(need, gain)['findings']))
        self.assertIn('因果', str(replay({**need, **gain})['findings']))
        self.assertFalse(replay(gain, need)['issues'])
        self.assertTrue(replay(dict(gain, 叙事='回忆'), need)['issues'])
        self.assertTrue(replay(dict(gain, 故事线='支线'), need)['issues'])

    def test_invalid_fields(self):
        for item in ({'季节': '不确定'}, {'故事线': ' '}, {'时刻': '24:00'}, {'时刻': '07:60'},
                     {'人物': {'甲': {'最短路程小时': -1}}}, {'人物': {'甲': {'最短路程小时': True}}}):
            with self.assertRaises(ValueError):
                memory.validate(item)

    def test_storyline_selection_for_generation(self):
        with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, NOVEL_SLANG_DIR=tmp):
            book = Path(tmp) / '海风'
            init(book, '通用', '第三人称')
            for n, name, place in [(1, '主线', '北城'), (2, '海上', '南岛')]:
                facts = {'故事线': name, '人物': {'阿禾': {'所在地': place}}, '认知': {'阿禾/' + place: '知道'}}
                memory.save(book, n, facts, body=place + '有风。', revision=0)
            for line, place, hidden in [('主线', '北城', '南岛'), ('海上', '南岛', '北城')]:
                data = dict(n=3, mode='续写', model='测试', storyline=line)
                views = studio.dispatch(book, dict(data, op='viewpoints'))
                self.assertEqual(views['perspectives']['阿禾'][0]['topic'], place)
                for name in ('', '阿禾'):
                    packet = studio.prepare_write(book, dict(data, perspective=name), {'测试': []})[1]
                    self.assertIn(place, str(packet))
                    self.assertNotIn(hidden, str(packet))

    def test_no_leak_after_jump(self):
        facts = {'人物': {'阿禾': {'生日': '2000-01-01', '生死': '死亡'}},
                 '认知': {'阿禾/潮位': '知道'}, '状态': {'阿禾/能力/游泳': '已掌握'}}
        report = replay(facts, {'叙事': '穿越', '日期': '1800-01-01'},
                        {'相隔天数': 2, '人物': {'阿禾': {'出场': '醒来'}}})
        self.assertFalse(report['issues'])
        self.assertFalse(report['perspectives']['阿禾'])
        self.assertNotIn('死亡', str(report['state']))
        self.assertFalse(report['state']['状态'])

    def test_rewrite_preview_and_era(self):
        with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, NOVEL_SLANG_DIR=tmp):
            book = Path(tmp) / '山海'
            init(book, '通用', '第三人称')
            for i, facts in enumerate([{'日期': '2000-12-31', '季节': '冬', '时刻': '10:00'},
                                       {'故事线': '远方', '日期': '2025-12-31'}, {'相隔天数': 1}], 1):
                version = memory.save(book, i, facts, body='海风。', revision=0)['version']
            self.assertEqual(world.chapter_date(book, 3), '2001-01-01')
            self.assertNotIn('远方', str(memory.context(book, 2)))
            memory.save(book, 3, {'相隔天数': -1})
            self.assertIn('早于', str(studio.dispatch(book, dict(op='audit', n=3))))
            memory.save(book, 3, restore=version)
            self.assertFalse(studio.dispatch(book, dict(op='audit', n=3))['findings'])
