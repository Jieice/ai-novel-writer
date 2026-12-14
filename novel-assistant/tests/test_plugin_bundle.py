from pathlib import Path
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
            import shutil
            shutil.copytree(source, install)
            book = Path(tmp) / '海边来信'
            subprocess.run([PYTHON, str(install/'scripts/novel.py'), 'init', str(book),
                            '--genre', '悬疑推理'], check=True, capture_output=True)
            (book/'正文卷/第1章.md').write_text('潮水退远了。', encoding='utf8')
            subprocess.run([PYTHON, str(install/'scripts/novel.py'), 'sync', str(book)],
                           check=True, capture_output=True)
            self.assertTrue((book/'项目文件/小说大纲.md').is_file())
            self.assertTrue((book/'项目文件/连载记忆.md').is_file())
            self.assertEqual(list((book/'.novel').glob('*.db'))[0].stat().st_size > 0, True)
