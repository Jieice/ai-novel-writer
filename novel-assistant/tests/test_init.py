from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from novel import init, GENRES
from review import check, inspect_text


class StartTest(unittest.TestCase):
    def test_genres(self):
        with tempfile.TemporaryDirectory() as tmp:
            for genre in GENRES:
                book = Path(tmp) / genre
                init(book, genre, '第三人称')
                self.assertTrue((book / '项目文件/伏笔追踪.md').exists())
                with self.assertRaises(FileExistsError):
                    init(book, genre, '第一人称')
                (book / '正文卷/第1章.md').write_text('潮退了。', encoding='utf8')
                self.assertEqual(check(book, 1)['editor_checklist'], GENRES[genre].split())

    def test_nested_path(self):
        with tempfile.TemporaryDirectory() as tmp:
            book = Path(tmp) / 'works' / 'sea' / 'book'
            init(book, '悬疑推理', '第三人称')
            self.assertTrue((book / '正文卷').is_dir())

    def test_format(self):
        self.assertFalse(inspect_text('一、潮声\n二、雪\n三、旧梦', 1)['errors'])
        self.assertTrue(inspect_text('# 第2章 错章', 1)['errors'])
