import subprocess
import os
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parents[1] / 'scripts'
sys.path.insert(0, str(SCRIPTS))
from export import export


class ProjectTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name) / '潮声'
        (self.root / '正文卷').mkdir(parents=True)
        (self.root / '项目文件').mkdir()
        self.first = self.root / '正文卷/第1章_退潮.md'
        self.first.write_text('# 第1章 退潮\n\n**渡口**空了。', encoding='utf8')

    def check(self, n):
        return subprocess.run([sys.executable, str(SCRIPTS / 'rewrite_decider.py'),
                               '--project', str(self.root), '--chapter', str(n)],
                              capture_output=True, encoding='utf8',
                              env={**os.environ, 'PYTHONUTF8': '1'})

    def test_missing(self):
        result = self.check(2)
        self.assertEqual(result.returncode, 3)
        self.assertNotIn('整章重写', result.stdout)

    def test_export(self):
        out = export(self.root, 1)
        self.assertEqual(out.name, '001 第1章_退潮.txt')
        self.assertEqual(out.read_text(encoding='utf8'), '第1章 退潮\n\n渡口空了。\n')
        with self.assertRaises(FileExistsError):
            export(self.root, 1)

    def test_ambiguous(self):
        (self.first.parent / '第1章.txt').touch()
        self.assertEqual(self.check(1).returncode, 3)

    def test_check(self):
        result = self.check(1)
        self.assertIn(result.returncode, (0, 1, 2), result.stderr)
        self.assertNotIn('Traceback', result.stdout + result.stderr)
