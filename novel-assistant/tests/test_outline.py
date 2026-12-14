import json
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from novel import init
import outline
from studio import dispatch


class OutlineTest(unittest.TestCase):
    def test_save_history_and_conflict(self):
        with tempfile.TemporaryDirectory() as tmp:
            book = Path(tmp) / '明日来信'
            init(book, '悬疑推理', '第一人称')
            old = dispatch(book, dict(op='outline', n=1))
            self.assertEqual(old['genre'], '悬疑推理')
            request = dict(op='outline_save', n=1, text='邮差的旅行', base=old['base'])
            dispatch(book, request)
            self.assertEqual(outline.read(book)['text'], request['text'])
            history = next((book / '项目文件/大纲历史').glob('*.md'))
            self.assertEqual(history.read_bytes().decode('utf8'), old['text'])
            with self.assertRaisesRegex(ValueError, '别处'):
                dispatch(book, dict(request, text='另一个窗口'))
            self.assertEqual(outline.read(book)['text'], request['text'])
            self.assertFalse(list((book / '正文卷').iterdir()))

    def test_model_fields(self):
        models = {'test': [sys.executable, '-c', 'import sys;sys.stdout.buffer.write(sys.stdin.buffer.read())']}
        data = dict(model='test', idea='一封信', target='两卷', scope='分卷大纲', genre='通用', body='正文')
        reply = json.loads(outline.generate(data, models, 10)['text'])
        self.assertEqual(reply['规划']['参考大纲'], '')
        self.assertNotIn('正文', reply)
        self.assertEqual(reply['规划']['创意'], '一封信')
        with self.assertRaises(ValueError):
            outline.generate(dict(data, idea=''), models, 10)
