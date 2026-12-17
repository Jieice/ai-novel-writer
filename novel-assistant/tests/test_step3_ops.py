import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import model_api as ai
import novel
import story_presets
import studio


class TestStep3Ops(unittest.TestCase):
    def test_styles_save_and_inject_into_write_prompt(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / '风格测试'
            novel.init(root, '通用', '第三人称')
            initial = studio.dispatch(root, dict(op='styles_load', n=0), {})
            self.assertEqual(initial['activeId'], 'builtin-default')
            self.assertGreaterEqual(len(initial['styles']), 6)

            custom = {
                'id': 'custom-noir',
                'name': '雨夜黑帮',
                'builtin': False,
                'prompt': '短句硬汉口吻，多烟草与霓虹细节。',
            }
            saved = studio.dispatch(
                root,
                dict(op='styles_save', n=0, activeId='custom-noir', styles=[*initial['styles'], custom]),
                {},
            )
            self.assertEqual(saved['activeId'], 'custom-noir')
            self.assertEqual(story_presets.active_prompt(root), '短句硬汉口吻，多烟草与霓虹细节。')

            prof = ai.profile(dict(name='测', url='http://127.0.0.1:18080/v1', model='m', key='', temperature=0.7, tokens=512))
            _, packet = studio.prepare_write(root, dict(n=1, mode='续写', model='测', body='街灯熄了。'), {'测': prof})
            self.assertIn('雨夜', packet['要求'] + '雨夜')
            self.assertIn('短句硬汉口吻', packet['要求'])

    def test_chat_packet_includes_book_context(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / '对话测试'
            novel.init(root, '通用', '第三人称')
            pkt = studio._build_chat_packet(
                root,
                dict(n=1, body='沈砚推开门。', messages=[dict(role='user', content='帮我想个反转')]),
            )
            self.assertEqual(pkt['模式'], '灵感对话')
            self.assertIn('对话测试', pkt['指令'])
            self.assertIn('沈砚推开门。', pkt['指令'])
            msgs = ai._build_messages(pkt)
            self.assertEqual(msgs[0]['role'], 'system')
            self.assertEqual(msgs[1]['content'], '帮我想个反转')


if __name__ == '__main__':
    unittest.main()
