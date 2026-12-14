import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import memory
from novel import init
import studio


class PerspectiveTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        env = patch.dict(os.environ, NOVEL_SLANG_DIR=tmp.name)
        env.start()
        self.addCleanup(env.stop)
        self.book = Path(tmp.name) / '潮声'
        init(self.book, '悬疑推理', '第三人称')
        self.save(1, {'人物': {'阿禾': {'身份': '邮差', '秘密': '隐瞒行踪'},
                             '老吴': {'身份': '船主', '秘密': '藏金地点'}},
                      '别名': {'小禾': '阿禾', '灰衣人': '老吴'}, '摘要': '密室暗号',
                      '认知': {'小禾/渡口停航': '知道', '阿禾/灰衣人是老吴': '不知',
                             '阿禾/赝品': '怀疑', '老吴/藏金地点': '已知'}})

    def save(self, n, facts):
        return memory.save(self.book, n, facts, body='上章剧透。', revision=0)

    def packet(self, n, name='阿禾', **options):
        data = dict(n=n, mode='续写', model='测试', body='雾散了。', perspective=name)
        return studio.prepare_write(self.book, dict(data, **options), {'测试': []})[1]

    def test_positive_only_and_author_default(self):
        for mode in ('续写', '润色'):
            packet = self.packet(2, mode=mode, selection='雾散' if mode == '润色' else '')
            self.assertIn('渡口停航', str(packet))
            for phrase in ['藏金地点', '隐瞒行踪', '老吴', '密室暗号', '赝品', '上章剧透', '灰衣人']:
                self.assertNotIn(phrase, str(packet))
        self.assertIn('藏金地点', str(self.packet(2, '')))

    def test_reveal_forget_restore_and_chapter_limit(self):
        reveal = self.save(2, {'认知': {'阿禾/灰衣人是老吴': '已知', '阿禾/渡口停航': '不知'}})
        self.assertNotIn('灰衣人', str(self.packet(2)))
        self.assertIn('灰衣人是老吴', str(self.packet(3)))
        self.assertNotIn('渡口停航', str(self.packet(3)))
        memory.save(self.book, 2, {})
        self.assertNotIn('灰衣人', str(self.packet(3)))
        memory.save(self.book, 2, restore=reveal['version'])
        self.assertIn('灰衣人', str(self.packet(3)))

    def test_same_names_and_ambiguous_alias(self):
        self.save(2, {'人物': {'李明（甲）': {'身份': '医生'}, '李明（乙）': {'身份': '船工'}},
                      '别名': {'小禾': '李明（甲）'}, '认知': {'李明（甲）/交班': '知道', '李明（乙）/钥匙': '已知'}})
        self.assertNotIn('渡口停航', str(self.packet(3)))
        self.assertNotIn('钥匙', str(self.packet(3, '李明（甲）')))
        self.assertIn('交班', str(self.packet(3, '李明（甲）')))
        for name in ('李明', '小禾', '不存在'):
            with self.assertRaises(ValueError):
                self.packet(3, name)

    def test_chain_and_cycle(self):
        self.save(2, {'别名': {'小邮差': '小禾', '甲': '乙', '乙': '甲'}, '认知': {'小邮差/钟声': '知道'}})
        ctx = memory.context(self.book, 3)
        self.assertEqual(ctx['state']['别名']['小邮差'], '阿禾')
        self.assertNotIn('甲', ctx['state']['别名'])
        self.assertIn('钟声', str(self.packet(3)))
        self.assertIn('循环', str(ctx['issues']))

    def test_preview_long_history_and_stale_view(self):
        for n in range(2, 6):
            self.save(n, {})
        self.save(6, {'人物': {'新客': {'身份': '掌柜'}}, '认知': {'阿禾/渡口停航': '不知'}})
        page = studio.load(self.book, 6)
        self.assertNotIn('新客', page['perspectives'])
        self.assertEqual(page['perspectives']['阿禾'], [dict(chapter=1, topic='渡口停航')])
        self.assertIn('渡口停航', str(self.packet(6)))
        self.assertNotIn('渡口停航', str(self.packet(7)))
        memory.save(self.book, 4, {'认知': {'阿禾/潮位': '知道'}})
        with self.assertRaisesRegex(ValueError, '前文已更新'):
            self.packet(6, perspectiveRevision=page['perspectiveRevision'])

    def test_conflicting_updates_and_blocked_prefix(self):
        result = self.save(2, {'别名': {'路人': '甲', '甲': '乙', '乙': '甲', '小邮差': '小禾'},
                               '认知': {'阿禾/渡口停航': '知道', '小邮差/渡口停航': '怀疑'}})
        self.assertIn('同章认知冲突', str(result['issues']))
        self.assertNotIn('渡口停航', str(self.packet(3)))
        self.assertNotIn('路人', memory.context(self.book, 3)['state']['别名'])
        self.assertTrue(any(row['chapter'] == 1 for row in memory.search(self.book, '小邮差')['hits']))
        self.save(3, {'别名': {'小禾': '老吴'}})
        self.assertNotIn('小邮差', memory.context(self.book, 4)['state']['别名'])
        self.assertFalse(any(row['chapter'] == 1 for row in memory.search(self.book, '小邮差')['hits']))
