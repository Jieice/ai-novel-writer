import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import editorial
import memory
from novel import init
import recorder
import studio


def note(text, scope='全书', mode='锁定'):
    return dict(范围=scope, 操作=mode, 名称='灯号', 内容=text)


class RecallTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        env = patch.dict(os.environ, NOVEL_SLANG_DIR=tmp.name)
        env.start()
        self.addCleanup(env.stop)
        self.root = Path(tmp.name) / '灯塔'
        init(self.root, '通用', '第三人称')
        self.models = {'离线': []}

    def save(self, n, **facts):
        return memory.save(self.root, n, facts, revision=0, body='潮水退去。')['version']

    def preview(self, n, **options):
        data = dict(n=n, model='离线', mode='续写', op='memory_preview')
        return studio.dispatch(self.root, dict(data, **options), self.models)

    def test_lock_supersede_retire_restore(self):
        self.save(1, 长篇记忆=[note('三短一长')])
        v = self.save(2, 长篇记忆=[note('五长一短')])
        self.save(3, 长篇记忆=[note('', mode='废弃')])
        self.assertIn('三短一长', self.preview(2)['raw'])
        self.assertNotIn('三短一长', self.preview(3)['raw'])
        self.assertIn('五长一短', self.preview(3)['raw'])
        self.assertNotIn('五长一短', str(memory.context(self.root, 4, '五长')))
        self.assertNotIn('灯号', self.preview(4)['raw'])
        page = studio.load(self.root, 3)
        self.assertEqual([i['status'] for i in page['notes']], ['旧版', '旧版', '已废弃'])
        self.assertIn('第1章', page['issues'][0])
        memory.save(self.root, 2, {})
        self.assertIn('三短一长', self.preview(3)['raw'])
        memory.save(self.root, 2, restore=v)
        self.assertIn('五长一短', self.preview(3)['raw'])

    def test_volume_line_and_branch(self):
        self.save(1, 长篇记忆=[note('夜里熄灯'), note('只点红灯', '本卷')])
        self.save(2, 故事线='远海', 长篇记忆=[note('只点绿灯', '本卷')])
        self.save(3, 摘要='开船')
        self.assertIn('只点红灯', self.preview(3)['raw'])
        self.assertNotIn('只点绿灯', self.preview(3)['raw'])
        self.assertIn('只点绿灯', self.preview(3, storyline='远海')['raw'])
        parts = [dict(first=1, title='第一卷'), dict(first=3, title='第二卷')]
        studio.save_volumes(self.root, dict(before=[], volumes=parts))
        raw = self.preview(3)['raw']
        self.assertIn('夜里熄灯', raw)
        self.assertNotIn('只点红灯', raw)
        self.assertIn('第二卷', raw)
        dest = self.root.parent / '分支'
        editorial.branch(self.root, 3, dest)
        self.assertNotIn('只点红灯', str(memory.context(dest, 4)))
        studio.save_volumes(self.root, dict(before=parts, volumes=parts[:1]))
        self.assertIn('只点红灯', self.preview(3)['raw'])

    def test_budget_and_preview_guard(self):
        self.save(1, 人物={'阿禾': {'秘密': '密室'}}, 认知={'阿禾/海水倒灌': '知道'}, 长篇记忆=[note('甲' * 5000)])
        preview = self.preview(2, budget=4000)
        self.assertGreater(preview['characters'], 5000)
        self.assertEqual(preview['characters'], sum(preview['sizes'].values()))
        self.assertEqual(preview['bytes'], len(preview['raw'].encode()))
        data = dict(n=2, model='离线', mode='续写', budget=4000, memoryHash=preview['memoryHash'])
        packet = studio.prepare_write(self.root, data, self.models)[1]
        self.assertEqual(json.loads(preview['raw']), packet['写前记忆'])
        for mode in ('润色', '续写'):
            pov = self.preview(2, mode=mode, body='涨潮。', selection='涨潮' if mode == '润色' else '', perspective='阿禾')
            self.assertNotIn('甲', pov['raw'])
            self.assertNotIn('密室', pov['raw'])
            self.assertIn('海水倒灌', pov['raw'])
        memory.save(self.root, 1, {})
        with self.assertRaisesRegex(ValueError, '重新预览'):
            studio.prepare_write(self.root, data, self.models)

    def test_rank_dedupe_and_no_future(self):
        self.save(1, 摘要='吴伯捡到铜锁', 地点='旧港', 别名={'吴伯': '老吴'}, 人物={'老吴': {'身份': '船主'}})
        self.save(2, 摘要='铜锁的另一条线索', 故事线='海上')
        self.save(3, 摘要='雨停了', 人物={f'旅客{i}号': {'身份': '乘客' * 20} for i in range(150)})
        self.save(4, 摘要='雨停了')
        self.save(5, 摘要='天亮了')
        self.save(6, 摘要='未来真相')
        view = self.preview(6, instruction='追查铜锁', body='吴伯归来。', place='旧港', budget=4000)
        self.assertLessEqual(view['characters'], 4000)
        self.assertEqual(view['raw'].count('雨停了'), 1)
        self.assertNotIn('未来真相', view['raw'])
        self.assertNotIn('另一条线索', view['raw'])
        result = json.loads(view['raw'])
        self.assertEqual(result['hits'][0]['chapter'], 1)
        self.assertIn('老吴', result['state']['人物'])
        memory.save(self.root, 5, {'叙事': '穿越'})
        self.assertNotIn('铜锁', self.preview(6, instruction='铜锁')['raw'])

    def test_invalid_and_model_generated_entries(self):
        for entries in ([note('')], [note('灯', '其他')], [note('红'), note('蓝')], [None], {}, ['锁定']):
            with self.assertRaises(ValueError):
                memory.validate({'长篇记忆': entries})
        response = json.dumps({'长篇记忆': [note('冒充作者')], '摘要': '点灯'})
        self.assertEqual([row['path'] for row in recorder.parse(response, '点灯')], [['摘要']])
        self.save(1, 长篇记忆=[note('作者记录')])
        with patch.object(editorial, 'model_call', return_value=response):
            editorial.extract(self.root, 1, {})
        self.assertIn('作者记录', self.preview(2)['raw'])
        self.assertNotIn('冒充作者', self.preview(2)['raw'])
