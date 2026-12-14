import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from novel import init
from studio import dispatch


class StudioTest(unittest.TestCase):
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
