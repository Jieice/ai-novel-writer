import subprocess
import os
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parents[1] / 'scripts'
CLI = SCRIPTS / 'novel.py'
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

    def run_cli(self, *args):
        return subprocess.run([sys.executable, str(CLI), *map(str, args)],
                              capture_output=True, encoding='utf8',
                              env={**os.environ, 'PYTHONUTF8': '1'})

    def test_missing(self):
        result = self.run_cli('check', self.root, 2)
        self.assertEqual(result.returncode, 3)
        self.assertNotIn('整章重写', result.stdout)

    def test_export_library(self):
        out = export(self.root, 1)
        self.assertEqual(out.name, '001 第1章_退潮.txt')
        self.assertEqual(out.read_text(encoding='utf8'), '第1章 退潮\n\n渡口空了。\n')
        with self.assertRaises(FileExistsError):
            export(self.root, 1)

    def test_ambiguous(self):
        (self.first.parent / '第1章.txt').touch()
        self.assertEqual(self.run_cli('check', self.root, 1).returncode, 3)

    def test_check(self):
        result = self.run_cli('check', self.root, 1)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertNotIn('Traceback', result.stdout + result.stderr)

    def test_strict(self):
        self.first.write_text('“没闭合。', encoding='utf8')
        self.assertEqual(self.run_cli('check', self.root, 1).returncode, 0)
        strict = self.run_cli('check', self.root, 1, '--strict')
        self.assertEqual(strict.returncode, 2, strict.stderr)

    def test_export_force(self):
        command = ('export', self.root, 1)
        first = self.run_cli(*command)
        self.assertEqual(first.returncode, 0, first.stderr)
        duplicate = self.run_cli(*command)
        self.assertEqual(duplicate.returncode, 3)
        replace = self.run_cli(*command, '--force')
        self.assertEqual(replace.returncode, 0, replace.stderr)
        custom = Path(self.root.parent) / '自定义导出'
        routed = self.run_cli(*command, '--output', custom)
        self.assertEqual(routed.returncode, 0, routed.stderr)
        self.assertTrue((custom/self.root.name/'001 第1章_退潮.txt').is_file())
