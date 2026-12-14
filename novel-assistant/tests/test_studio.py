import sys
import os
from unittest.mock import patch
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from novel import init
from studio import dispatch


class StudioTest(unittest.TestCase):
    def test_theme_persists_across_books(self):
        with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, NOVEL_SLANG_DIR=tmp):
            first, second = Path(tmp) / '港', Path(tmp) / '山'
            for book in (first, second):
                init(book, '通用', '第三人称')
            self.assertEqual(dispatch(first, dict(op='load'))['theme'], 'day')
            for value in ('night', 'sage', 'day'):
                dispatch(first, dict(op='theme', n=1, theme=value))
                self.assertEqual(dispatch(second, dict(op='load'))['theme'], value)
            with self.assertRaises(ValueError):
                dispatch(first, dict(op='theme', n=1, theme='other'))
            self.assertEqual(dispatch(first, dict(op='load'))['revision'], 0)

    def test_edit(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / '港'
            init(root, '年代乡土', '第一人称')
            self.assertEqual(dispatch(root, dict(op='load'))['revision'], 0)
            request = dict(op='save', n=1, body='晚风。', facts={'关系': {'甲/乙': '旧友'}}, revision=0)
            data = dispatch(root, request)
            self.assertEqual(data['state']['关系']['甲/乙'], '旧友')
            with self.assertRaises(ValueError):
                dispatch(root, request)
            request.update(revision=data['revision'], body='风停了。')
            new = dispatch(root, request)
            with self.assertRaises(ValueError):
                dispatch(root, request)
            restored = dispatch(root, dict(op='restore', n=1, id=data['revision'], revision=new['revision']))
            self.assertEqual(restored['body'], '晚风。')
            self.assertEqual(len(restored['history']), 3)
