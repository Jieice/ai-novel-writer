from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
PYTHON = sys.executable


class PluginBundleTest(unittest.TestCase):
    def test_standalone_install(self):
        with tempfile.TemporaryDirectory() as tmp:
            source = ROOT / 'skills/novel-assistant'
            install = Path(tmp) / 'novel-assistant'
            shutil.copytree(source, install)
            book = Path(tmp) / 'work' / '海边来信'
            cli = install / 'scripts/novel.py'
            subprocess.run([PYTHON, str(cli), 'init', str(book), '--genre', '悬疑推理'],
                           check=True, capture_output=True)
            chapter = book/'正文卷/第1章.md'
            chapter.write_text('“潮水退远了。', encoding='utf8')
            subprocess.run([PYTHON, str(cli), 'sync', str(book)],
                           check=True, capture_output=True)
            self.assertTrue((book/'项目文件/小说大纲.md').is_file())
            self.assertTrue((book/'项目文件/连载记忆.md').is_file())
            self.assertGreater(next((book/'.novel').glob('*.db')).stat().st_size, 0)
            strict = subprocess.run([PYTHON, str(cli), 'check', str(book), '1', '--strict'])
            self.assertEqual(strict.returncode, 2)
            exp = [PYTHON, str(cli), 'export', str(book), '1']
            self.assertEqual(subprocess.run(exp).returncode, 0)
            self.assertEqual(subprocess.run(exp).returncode, 3)
            self.assertEqual(subprocess.run(exp+['--force']).returncode, 0)
