import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import archives
from novel import init
from studio import dispatch, prepare_write


class CraftTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        env = patch.dict(os.environ, NOVEL_SLANG_DIR=tmp.name)
        env.start()
        self.addCleanup(env.stop)
        self.root = Path(tmp.name) / '潮汐'
        init(self.root, '通用', '第三人称')

    def call(self, op, n=1, **data):
        return dispatch(self.root, dict(op=op, n=n, **data))

    def save(self, n, facts, body='潮水退去。', revision=0):
        return self.call('save', n, facts=facts, body=body, revision=revision)['revision']

    def test_behavior_sources_and_line_boundaries(self):
        self.save(1, {'人物': {'阿禾': {'性格': '谨慎'}}, '别名': {'禾子': '阿禾'},
                      '认知': {'阿禾/密信': '不知'}, '状态': {'阿禾/目标': '出海'}})
        self.save(2, {'故事线': '支线', '认知': {'阿禾/密信': '知道'}})
        self.save(3, {'叙事': '回忆', '认知': {'阿禾/密信': '知道'}})
        self.save(4, {'人物': {'阿禾': {'性格': '冲动'}}})
        body = '🌊。禾子说：“密信藏在船上。”阿禾贸然登船。'
        def review(**facts):
            return self.call('craft', 4, facts=facts, body=body)['people']
        rows = review(状态={'阿禾/目标': '回家'})
        self.assertEqual([r['kind'] for r in rows], ['动机', '认知', '行为'])
        self.assertTrue(all(r['source'] == 1 for r in rows))
        self.assertEqual(body[slice(*rows[1]['span'])], '禾子说：“密信藏在船上。”')
        self.assertFalse(review(故事线='支线'))
        self.assertFalse(review(叙事='回忆'))
        self.assertFalse(review(叙事='穿越'))
        self.assertEqual([r['kind'] for r in review(人物={'阿禾': {'性格': '冲动'}}, 认知={'禾子/密信': '知道'},
                         状态={'阿禾/目标': '回家', '阿禾/动机': '风浪过大'})], ['性格变化'])

    def test_names_and_dialogue(self):
        self.save(1, {'人物': {p: {'身份': '船员'} for p in ('李明（甲）', '李明（乙）', '李明远')},
                      '认知': {'李明（甲）/密信': '不知', '李明远/密信': '不知'}})
        rows = self.call('craft', 2, facts={}, body='李明说：“密信在这里。”李明远问：“密信呢？”李明远说：“我不知道密信在哪。”')['people']
        self.assertEqual([r['kind'] for r in rows], ['称呼待核对'])
        self.save(2, {'叙事': '穿越'})
        self.assertFalse(self.call('craft', 3, facts={}, body='李明远说：“密信在这。”')['people'])

    def test_prose_distinct_offsets(self):
        body = '🌊。这意味着要走了。难以言喻的心情。难以言喻的心情。他不是怕，而是累。'
        rows = self.call('craft', facts={}, body=body)['prose']
        self.assertEqual([r['kind'] for r in rows], ['总结腔', '套话', '套话', '相邻重复', '模板句式'])
        a, b = rows[3]['span']
        self.assertEqual(body[a:b], '难以言喻的心情。')
        self.assertEqual(a, body.rindex('难以言喻'))
        self.assertFalse(self.call('load')['revision'])

    def test_sample_backup_and_stale_revision(self):
        a = self.save(1, {}, '船工却不走。船工却不回头。')
        b = self.save(2, {})
        self.call('author_save', 3, chapters=[a, b], rev=0)
        with self.assertRaisesRegex(ValueError, '其他窗口'):
            self.call('author_save', 3, chapters=[], rev=0)
        self.call('author_save', 2, chapters=[], rev=1)
        self.assertEqual(self.call('author_samples', 3)['chosen'], [b])
        clone = self.root.parent / '恢复'
        archives.recover(Path(archives.backup(self.root)), clone)
        self.assertEqual(dispatch(clone, dict(op='author_samples', n=3))['chosen'], [b])
        self.save(2, {}, '天晴。', revision=b)
        self.assertEqual(self.call('author_samples', 3)['skipped'], 1)
        for ids in ([b], [a,a], [True], []):
            with self.assertRaises(ValueError):
                self.call('author_profile', 3, chapters=ids)

    def test_voice_and_author_do_not_add_sample_text(self):
        a = self.save(1, {'人物': {'小李': {'身份': '船员'}}}, '秘密暗号。小李却不走。他却不回头。')
        future = self.save(2, {}, '后文。')
        self.call('voice_save', 2, name='小李', role='玩家', note='轻声')
        style = dict(author=[a], speaker='小李')
        req = dict(n=2, mode='续写', body='海风。', model='本地', style=style, perspective='小李')
        packet = prepare_write(self.root, req, {'本地': []})[1]
        self.assertNotIn('秘密暗号', str(packet))
        self.assertIn('却（2次）', packet['要求'])
        self.assertIn('轻声', packet['要求'])
        self.assertEqual(self.call('style_preview', 2, style=style, excerpt='海风。', perspective='小李')['text'], packet['要求'])
        with self.assertRaises(ValueError):
            prepare_write(self.root, dict(req, style=dict(author=[future])), {'本地': []})

    def test_draft_year_and_relative_date(self):
        self.save(1, {'日期': '2019-12-31'})
        self.save(2, {'日期': '2008'})
        self.call('year_save', 2, bookYear=2010)
        calendar = {'相隔天数': 1}
        self.assertEqual(self.call('slang', 2, calendar=calendar)['year'], 2020)
        self.assertEqual(self.call('slang', 2, calendar={})['year'], 2010)
        style = dict(level='自然', scene='职场')
        req = dict(n=2, model='本地', mode='续写', body='老板让大家加班。', calendar=calendar, style=style)
        text = self.call('style_preview', 2, excerpt=req['body'], calendar=calendar, style=style)['text']
        self.assertIn('打工人', text)
        self.assertEqual(prepare_write(self.root, req, {'本地': []})[1]['要求'], text)
        self.assertEqual(self.call('year_save', 2, chapterYear=1999, calendar=calendar)['year'], 1999)

    def test_word_limits(self):
        self.call('year_save', bookYear=2020)
        self.call('limits_save', title='打工人', limits='年龄=18-30 地区=上海 场景=职场', before='')
        with self.assertRaisesRegex(ValueError, '已变化'):
            self.call('limits_save', title='打工人', limits='', before='')
        with self.assertRaisesRegex(ValueError, '限定示例'):
            self.call('limits_save', title='内卷', limits='年龄=30-18', before='')
        def preview(**options):
            return self.call('style_preview', style=dict(level='自然', **options), excerpt='老板让大家加班。')['text']
        for age in (18,30):
            self.assertIn('打工人', preview(age=age, region='上海', scene='职场'))
        for age, region, scene in [(17,'上海','职场'),(18,'北京','职场'),(30,'上海','校园'),(None,'上海','职场')]:
            self.assertNotIn('打工人', preview(age=age, region=region, scene=scene))
            with self.assertRaisesRegex(ValueError, '限定'):
                preview(age=age, region=region, scene=scene, terms=['打工人'])
        self.call('import_terms', rows=[dict(title='测试梗', summary='演示', source='自编', tags='地区=上海', periods='2020')])
        with self.assertRaisesRegex(ValueError, '限定'):
            preview(terms=['测试梗'])
        self.assertIn('测试梗', preview(terms=['测试梗'], region='上海'))

    def test_marks_restored_and_invalidated(self):
        facts = {'人物': {'阿禾': {'性格': '谨慎'}}}
        version = self.save(1, facts)
        draft = dict(facts={}, body='阿禾贸然登船。')
        row = self.call('craft', 2, **draft)['people'][0]
        change = dict(**draft, id=row['id'], decision='刻意安排', before='')
        self.call('craft_mark', 2, **change)
        with self.assertRaisesRegex(ValueError, '其他窗口'):
            self.call('craft_mark', 2, **change)
        clone = self.root.parent / '副本'
        archives.recover(Path(archives.backup(self.root)), clone)
        restored = dispatch(clone, dict(op='craft', n=2, **draft))
        self.assertEqual(restored['people'][0]['mark'], '刻意安排')
        self.assertFalse(self.call('craft', 2, facts={}, body='阿禾贸然进城。')['people'][0]['mark'])
        self.save(1, facts, '改写了依据。', version)
        self.assertFalse(self.call('craft', 2, **draft)['people'][0]['mark'])
        with self.assertRaisesRegex(ValueError, '依据已变化'):
            self.call('craft_mark', 2, **change)

    def test_prose_decisions_per_occurrence(self):
        draft = dict(facts={}, body='难以言喻。难以言喻。')
        row = self.call('craft', **draft)['prose'][1]
        marked = self.call('craft_mark', **draft, id=row['id'], before='', decision='误报')
        self.assertEqual([v['mark'] for v in marked['prose']], ['', '误报', ''])
        self.assertFalse(self.call('craft', facts={}, body='难以言喻。')['prose'][0]['mark'])
        self.assertFalse(self.call('craft', 2, **draft)['prose'][1]['mark'])
        self.assertFalse(self.call('craft_mark', **draft, id=row['id'], before='误报', decision='')['prose'][1]['mark'])

    def test_scene_clues_lines_and_resolutions(self):
        self.save(1, {'伏笔': {'票根': '藏字', '绳结': '暗号', '钥匙': '埋入'}, '期限': {'钥匙': 3, '绳结': 2}})
        self.save(2, {'故事线': '副线', '伏笔': {'票根': '已回收', '烟花': '埋入'}})
        self.save(3, {'伏笔': {'票根': '已回收'}})
        draft = '🌊。票根突然烧了。烟花。'
        def report(**facts):
            return self.call('craft_scene', 3, body=draft, facts=facts)
        rows = report(伏笔={'绳结': '已回收'})['clues']
        self.assertEqual([r['name'] for r in rows], ['钥匙', '票根'])
        self.assertEqual(draft[slice(*rows[1]['span'])], '票根')
        self.assertIn('本章到期', rows[0]['kind'])
        self.assertIn('已逾期', report()['clues'][0]['kind'])
        self.assertFalse(report(叙事='穿越')['clues'])
        self.assertFalse(report(叙事='回忆')['clues'])
        self.assertEqual(len(report()['pacing']), 2)
        self.assertIn('突然', report()['pacing'][-1]['note'])

    def test_ensemble_respects_names_and_versions(self):
        facts = {'人物': {p: {'身份': '船员'} for p in ('李明（甲）', '李明（乙）', '阿禾')}, '别名': {'小甲': '李明（甲）'}}
        a = self.save(1, facts, '李明说：“别算我。”小甲问：“走吗？”阿禾说：“密信，走吧。”阿禾说：“密信，藏好吧。”')
        self.save(2, {'故事线': '副线'}, '阿禾问：“谁？”')
        report = self.call('craft_scene', 3, body='李明说：“不明。”', facts={})
        rows = {v['name']: v for v in report['voices']}
        self.assertEqual(set(rows), {'李明（甲）', '阿禾'})
        self.assertIn('前文 2 条', rows['阿禾']['hint'])
        self.assertIn('「吧」2次', rows['阿禾']['hint'])
        self.assertIn('前文 1 条', rows['李明（甲）']['hint'])
        style = dict(ensemble=dict(line='主线', names=list(rows), stamp=report['stamp']))
        req = dict(n=3, mode='续写', body='海风。', model='本地', style=style, perspective='阿禾')
        packet = prepare_write(self.root, req, {'本地': []})[1]
        self.assertIn('对白指纹', packet['要求'])
        self.assertNotIn('密信', str(packet))
        with self.assertRaisesRegex(ValueError, '故事线'):
            self.call('style_preview', 3, excerpt='', style=style, storyline='副线')
        self.save(1, facts, '阿禾说：“新台词。”', a)
        with self.assertRaisesRegex(ValueError, '前文已变化'):
            self.call('style_preview', 3, excerpt='', style=style)

    def test_duet_uses_same_memory_and_selection(self):
        self.save(1, {'状态': {'船票': '撕开'}})
        req = dict(n=2, mode='润色', body='海风。海风。', selection='海风。', selectionStart=3, model='本地')
        def packet(**extra):
            return prepare_write(self.root, dict(req, **extra), {'本地': []})[1]
        a, b = packet(variant='用简练动作推动情节'), packet(variant='突出感官细节和人物反应')
        self.assertNotEqual(a.pop('要求'), b.pop('要求'))
        self.assertEqual(a, b)
        self.assertEqual(a['选段起点'], 3)
        with self.assertRaisesRegex(ValueError, '方向'):
            packet(variant='其它')
