import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import model_api as ai
import novel
import story_bible
import studio


class TestStoryBible(unittest.TestCase):
    def test_save_load_and_prompt_injection(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / '设定测试'
            novel.init(root, '通用', '第三人称')
            self.assertIsNone(story_bible.prompt_summary(root))

            payload = {
                'world': {
                    'era': '民国雾港',
                    'geography': '老码头与灯塔',
                    'powerSystem': '无超自然硬核推理',
                    'coreConflict': '追查永安号沉船真相',
                    'notes': '不得出现现代手机',
                },
                'characters': [
                    {
                        'id': 'c1',
                        'name': '沈砚',
                        'role': '主角',
                        'identity': '调查员',
                        'age': '28',
                        'personality': '冷静克制',
                    },
                ],
                'organizations': [
                    {'id': 'o1', 'name': '青帮码头商会', 'kind': '帮派', 'stance': '敌对'},
                ],
                'ranks': [
                    {'id': 'r1', 'system': '警署职级', 'levels': ['巡警', '探长', '总探长'], 'notes': ''},
                ],
                'relationships': [
                    {'id': 'rel1', 'from': '沈砚', 'to': '顾青', 'relation': '旧识', 'tension': '互相试探'},
                ],
                'foreshadows': [
                    {'id': 'f1', 'title': '黄铜怀表', 'plantedChapter': 1, 'dueChapter': 8, 'status': '未回收', 'detail': '刻有船长缩写'},
                    {'id': 'f2', 'title': '旧船票', 'plantedChapter': 1, 'dueChapter': 3, 'status': '已回收', 'detail': '已揭晓'},
                ],
            }
            saved = studio.dispatch(root, dict(op='bible_save', n=0, bible=payload), {})
            self.assertEqual(saved['bible']['characters'][0]['name'], '沈砚')
            self.assertEqual(saved['bible']['ranks'][0]['levels'], ['巡警', '探长', '总探长'])

            summary = story_bible.prompt_summary(root)
            self.assertIsNotNone(summary)
            self.assertIn('世界观', summary)
            self.assertEqual(len(summary['待回收伏笔']), 1)  # 已回收的不再占写前上下文

            # Verify prepare_write automatically injects 本书设定集
            prof = ai.profile(dict(name='测', url='http://127.0.0.1:18080/v1', model='m', key='', temperature=0.7, tokens=512))
            _, packet = studio.prepare_write(root, dict(n=1, mode='续写', model='测', body='夜雾渐浓。'), {'测': prof})
            self.assertIn('本书设定集', packet['写前记忆'])
            self.assertEqual(packet['写前记忆']['本书设定集']['角色档案'][0]['姓名'], '沈砚')

    def test_ai_generate_character_parses_fenced_json(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / 'AI生成测试'
            novel.init(root, '通用', '第三人称')
            prof = ai.profile(dict(name='测', url='http://127.0.0.1:18080/v1', model='m', key='', temperature=0.7, tokens=512))
            fake_reply = '```json\n{"name":"林伯","role":"反派","identity":"钟表匠","personality":"表面慈祥实则狠辣"}\n```'
            with mock.patch.object(ai, 'complete', return_value=fake_reply):
                res = story_bible.ai_generate(
                    root,
                    dict(kind='character', prompt='老钟表匠', model='测', profileRevision=prof.revision),
                    {'测': prof},
                    timeout=30,
                )
            self.assertEqual(res['generated']['name'], '林伯')
            self.assertEqual(res['generated']['role'], '反派')


if __name__ == '__main__':
    unittest.main()
