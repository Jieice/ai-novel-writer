import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import memory
from novel import init
import shelf


class ShelfTest(unittest.TestCase):
    def test_move_refresh_and_forget(self):
        with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, NOVEL_SLANG_DIR=tmp):
            a, b, moved = [Path(tmp).resolve() / p for p in ('雾港', '夜航', '迁移')]
            for book in (a, b, a):
                if not book.exists():
                    init(book, '悬疑推理', '第三人称')
                shelf.remember(book)
            self.assertEqual(len(shelf.entries()), 2)
            memory.save(a, 1, {}, body='# 第 1 章\n船来了。', revision=0)
            shelf.remember(a, refresh=True)
            self.assertEqual(shelf.entries()[0][:5], (str(a), '雾港', '悬疑推理', 1, 3))
            a.rename(moved)
            shelf.remember(moved, a)
            self.assertEqual(len(shelf.entries()), 2)
            shelf.forget(moved)
            self.assertEqual(shelf.entries()[0][0], str(b))
            self.assertEqual(len(memory.history(moved, 1)), 1)
