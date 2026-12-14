import json
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import editorial as e
import memory as m
from novel import init


class EditorialTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name) / '风'
        init(self.root, '无限流', '第三人称')
        for n, body in enumerate(['“上船吧。”', '山高路远。'], 1):
            (self.root / f'正文卷/第{n}章.md').write_text(body, encoding='utf8')
        m.sync(self.root)

    def test_roles(self):
        cfg = {'默认': [sys.executable, '-X', 'utf8', '-c',
                      'import json,sys; d=json.load(sys.stdin); print(d["角色"],len(d["材料"].get("编辑意见",{})))']}
        self.assertEqual(len(e.review(self.root, 2)['任务']), 2)
        result = e.review(self.root, 2, True, cfg)
        self.assertEqual(result['主笔'], '主笔 5')
        self.assertEqual(len(result), 6)

    def test_model(self):
        cfg = {'记录员': [sys.executable, '-X', 'utf8', '-c',
                        'import json,sys; print(json.dumps({"摘要":json.load(sys.stdin)["正文"]}))']}
        e.extract(self.root, 1, cfg)
        self.assertIn('上船', m.context(self.root, 2)['timeline'][0]['摘要'])
        with self.assertRaises(ValueError):
            m.save(self.root, 1, {}, expected='别人刚改过')

    def test_branch(self):
        dest = self.root.parent / '风二'
        m.save(self.root, 1, {'伏笔': {'灯': '埋入'}})
        m.save(self.root, 2, {'伏笔': {'灯': '已回收'}})
        e.branch(self.root, 1, dest)
        self.assertEqual(e.stats(dest)['章节数'], 1)
        self.assertGreater(e.stats(dest)['趋势'][0]['对话占比'], 0)
        self.assertEqual(m.context(dest, 2)['state']['伏笔']['灯'], '埋入')
        self.assertNotIn('山高', str(e.review(dest, 1)))
        with self.assertRaises(FileExistsError):
            e.branch(self.root, 1, dest)

    def test_custom_notes(self):
        path = self.root / '项目文件/连载记忆.md'
        path.write_text('手写笔记', encoding='utf8')
        with self.assertRaises(ValueError):
            m.save(self.root, 1, {}, body='改写。')
        self.assertEqual(path.read_text(encoding='utf8'), '手写笔记')
        self.assertEqual(m.chapter(self.root, 1).read_text(encoding='utf8'), '“上船吧。”')
