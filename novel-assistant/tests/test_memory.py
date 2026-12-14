from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import memory as m
from novel import init


class MemoryTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.book = Path(tmp.name) / '海'
        init(self.book, '悬疑推理', '第一人称')
        for n, line in enumerate(['船上有一把锁。', '真相藏在雾里。'], 1):
            (self.book / f'正文卷/第{n}章.md').write_text(line, encoding='utf8')

    def test_import(self):
        self.assertEqual(m.sync(self.book)['chapters'], 2)
        m.sync(self.book)
        self.assertEqual(len(m.history(self.book, 1)), 1)
        before = m.context(self.book, 2, '锁 真相')
        self.assertEqual(len(before['hits']), 1)
        self.assertNotIn('真相', str(before))

    def test_restore_and_replay(self):
        facts = {'状态': {'船长': '离港'}, '收支': {'钱': 12}, '伏笔': {'锁': '埋入'}, '期限': {'锁': 2}}
        v = m.save(self.book, 1, facts)['version']
        result = m.save(self.book, 2, {'前提': {'船长': '在港'}, '收支': {'钱': -15}, '知情前提': {'船长/锁': '知道'}})
        self.assertEqual(len(result['issues']), 4)
        m.save(self.book, 1, {'状态': {'船长': '在港'}, '收支': {'钱': 22}, '认知': {'船长/锁': '知道'}}, body='旧船靠岸。')
        self.assertEqual(m.context(self.book, 3)['issues'], [])
        self.assertEqual(m.save(self.book, 1, restore=v)['issues'], result['issues'])
        self.assertIn('锁', m.context(self.book, 2)['previous'])
        self.assertEqual(len(m.history(self.book, 1)), 3)
        self.assertEqual(m.context(self.book, 3)['state']['余额']['钱'], -3)

    def test_disk_changes(self):
        m.sync(self.book)
        p = self.book / '正文卷/第1章.md'
        p.write_text('本地修改', encoding='utf8')
        with self.assertRaises(ValueError):
            m.save(self.book, 1, restore=1)
        with self.assertRaises(ValueError):
            m.sync(self.book)
        self.assertEqual(p.read_text(encoding='utf8'), '本地修改')

    def test_invalid_input(self):
        for facts in [{'收支': {'钱': '未知'}}, {'期限': {'玉': -1}}, {'其他': 1}]:
            with self.assertRaises(ValueError):
                m.save(self.book, 1, facts)
        self.assertFalse(m.history(self.book, 1))
