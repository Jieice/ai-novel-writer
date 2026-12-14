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
