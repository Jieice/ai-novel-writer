import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
from types import SimpleNamespace
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import manuscript
import memory
import model_api
import novel
import outline
import serial_jobs
import story_bible
import studio
import writing_tools


def jobs():
    server = SimpleNamespace(write_lock=threading.Lock(), shutdown_event=threading.Event(),
                             models={'模型': ['mock']}, write_timeout=5)
    return serial_jobs.SerialJobs(server, studio.prepare_write)


def draft():
    tasks = [dict(n=n, brief=f'写第{n}章', revision=0, checked=True, stage='write') for n in range(1, 4)]
    return dict(op='batch_start', rev=0, plan=dict(model='模型', tasks=tasks, targetWords=2000))


def crash_after_first(root):
    def generate(root, plan, task, body):
        if task['n'] == 2:
            os._exit(42)
        return '第一章正文。'
    worker = jobs()
    worker._generate = generate
    worker.manage(root, draft())
    worker.server.write_lock.acquire(timeout=10)


class WritingToolsTest(unittest.TestCase):
    def setUp(self):
        td = tempfile.TemporaryDirectory()
        self.addCleanup(td.cleanup)
        env = patch.dict(os.environ, HOME=td.name, USERPROFILE=td.name, NOVEL_SLANG_DIR=td.name)
        env.start()
        self.addCleanup(env.stop)
        self.root = Path(td.name) / '甲' / '雾港'
        self.other = Path(td.name) / '乙' / '雾港'
        for root in (self.root, self.other):
            novel.init(root, '通用', '第三人称')
        self.jobs = jobs()

    def call(self, op, **kw):
        return studio.dispatch(self.root, dict(op=op, **kw))

    def wait(self):
        lock = self.jobs.server.write_lock
        self.assertTrue(lock.acquire(timeout=10))
        lock.release()
        return self.jobs.manage(self.root, dict(op='batch_status'))

    def test_retry_only_failed_chapter(self):
        calls = []
        def generate(root, plan, task, body):
            calls.append(task['n'])
            if len(calls) == 3:
                raise ValueError('流中断')
            return f"第{task['n']}章 夜雨\n\n港口传来汽笛声。"
        self.jobs._generate = generate
        self.jobs.manage(self.root, draft())
        failed = self.wait()
        self.assertEqual(failed['plan']['status'], 'failed')
        self.assertEqual([r['n'] for r in failed['current']], [1, 2])
        self.assertIsNone(self.jobs.manage(self.other, dict(op='batch_status'))['plan'])
        self.jobs.manage(self.root, dict(failed, op='batch_start'))
        self.assertEqual(self.wait()['plan']['status'], 'done')
        self.assertEqual(calls, [1, 2, 3, 3])

    def test_group_wash_and_proofread_with_recovery(self):
        run = draft()
        run['plan'].update(autoWash=True, washModel='洗', typoModel='校')
        models = self.jobs.server.models
        for name in ('洗', '校'):
            models[name] = model_api.Profile(name, 'http://127.0.0.1:1234/v1', name, 0.5, 4096)
        revisions = dict(washModel=models['洗'].revision, typoModel=models['校'].revision)
        calls = []
        def respond(model, packet, *args, **kwargs):
            calls.append(model.name)
            if len(calls) == 4:
                raise ValueError('中断')
            if model.name == '校':
                self.assertEqual(packet['洗稿'], '洗后的段落。')
                return '校对的段落。'
            return '洗后的段落。'
        with patch('editorial.model_call', return_value='原来的段落。'), patch.object(model_api, 'complete', respond):
            self.jobs.manage(self.root, dict(run, revisions=revisions))
            failed = self.wait()
            self.assertEqual(calls, ['洗', '洗', '洗', '校', '校', '校'])
            self.assertEqual(failed['plan']['tasks'][0]['stage'], 'typo')
            self.assertEqual(studio.load(self.root, 1)['body'], '原来的段落。')
            self.jobs = serial_jobs.SerialJobs(self.jobs.server, studio.prepare_write)
            self.jobs.manage(self.root, dict(failed, op='batch_start', revisions=revisions, washOnly=1))
            self.assertEqual(self.wait()['plan']['status'], 'done')
            self.assertEqual(calls[6:], ['校'])
            self.assertEqual(studio.load(self.root, 1)['body'], '校对的段落。')
            with memory.database(self.root) as db:
                self.assertFalse(db.execute("SELECT 1 FROM notebook WHERE scope='serial_wash'").fetchone())

    def test_pause_discards_unfinished_output(self):
        waiting, release = threading.Event(), threading.Event()
        def generate(*args):
            waiting.set()
            release.wait(5)
            return '未完成。'
        self.jobs._generate = generate
        run = self.jobs.manage(self.root, draft())
        self.assertTrue(waiting.wait(5))
        self.jobs.manage(self.root, dict(op='batch_pause', runId=run['runId']))
        release.set()
        paused = self.wait()
        self.assertEqual(paused['plan']['status'], 'paused')
        self.assertFalse(paused['current'])
        self.jobs._generate = lambda *args: '已完成。'
        self.jobs.manage(self.root, dict(paused, op='batch_start'))
        self.assertEqual(self.wait()['plan']['status'], 'done')

    def test_restart_after_abrupt_exit(self):
        child = subprocess.run([sys.executable, str(Path(__file__).resolve()), '--crash', str(self.root)], timeout=20)
        self.assertEqual(child.returncode, 42)
        state = self.wait()
        self.assertEqual(state['plan']['status'], 'paused')
        self.assertEqual(state['plan']['tasks'][0]['stage'], 'done')
        self.assertEqual(state['plan']['tasks'][0]['revision'], state['current'][0]['id'])
        self.assertEqual((self.root / '正文卷/第1章.md').read_text(encoding='utf8'), '第一章正文。')
        calls = []
        self.jobs._generate = lambda root, plan, task, body: calls.append(task['n']) or '续稿。'
        self.jobs.manage(self.root, dict(state, op='batch_start'))
        self.assertEqual(self.wait()['plan']['status'], 'done')
        self.assertEqual(calls, [2, 3])

    def test_deleted_chapter_revision_not_reused(self):
        original = memory.save(self.root, 1, {}, body='原稿。', revision=0)['version']
        data = draft()
        data['plan']['tasks'][0]['revision'] = original
        data['rev'] = self.jobs.manage(self.root, dict(data, op='batch_save'))['rev']
        self.call('delete_chapter', n=1)
        memory.save(self.root, 1, {}, body='作者新稿。', revision=0)
        with self.assertRaisesRegex(ValueError, '已更新'):
            self.jobs.manage(self.root, data)
        self.assertEqual(studio.load(self.root, 1)['body'], '作者新稿。')

    def test_import_atomic_and_preserve_preface(self):
        parts = manuscript.preview('序言\r\n## 第九章 海\n起雾了。\n第十章 夜')['parts']
        self.assertEqual([p['title'] for p in parts], ['', '海', '夜'])
        with self.assertRaisesRegex(ValueError, '非空正文'):
            manuscript.append(self.root, dict(parts=parts))
        self.assertFalse(self.call('read_all')['chapters'])
        self.assertFalse(list((self.root / '正文卷').glob('第*章*')))
        parts[-1]['body'] = '晚风。'
        self.assertEqual(manuscript.append(self.root, dict(parts=parts)), (1, 3))
        self.assertEqual(studio.load(self.root, 2)['body'], '第2章 海\n\n起雾了。')
        with self.assertRaisesRegex(ValueError, '目录已更新'):
            manuscript.append(self.root, dict(parts=parts, first=1))

    def test_outline_duplicates_and_stale_base(self):
        data = dict(source='夜雨 雾港', first=1, base=outline.read(self.root)['base'],
                    items=[dict(title='灯塔', scene='码头', hook='潮声')])
        linked = manuscript.link(self.root, data)
        self.assertIn('悬念：潮声', linked['text'])
        with self.assertRaisesRegex(ValueError, '已拆章'):
            manuscript.link(self.root, dict(data, source=' 夜雨  雾港 ', first=2))
        with self.assertRaisesRegex(ValueError, '已关联'):
            manuscript.link(self.root, dict(data, source='孤舟'))
        with self.assertRaisesRegex(ValueError, '别处修改'):
            manuscript.link(self.root, dict(data, source='孤舟', first=2))
        self.assertFalse(self.call('read_all')['chapters'])

    def test_bible_conflict_and_corruption(self):
        old = self.call('bible_load')
        self.call('bible_save', base=old['base'], bible={'world': {'era': '近代'}})
        with self.assertRaisesRegex(ValueError, '已被修改'):
            self.call('bible_save', base=old['base'], bible=old['bible'])
        path = self.root / story_bible.BIBLE_REL
        path.write_bytes(b'{')
        with self.assertRaisesRegex(ValueError, '损坏'):
            self.call('bible_load')
        with self.assertRaisesRegex(ValueError, '损坏'):
            self.call('bible_save', bible=old['bible'])
        self.assertEqual(path.read_bytes(), b'{')

    def test_prompts_isolation_conflict_and_reset(self):
        defaults = self.call('prompts_load')['prompts']
        changed = dict(defaults, 续写='只写对话')
        saved = self.call('prompts_save', rev=0, prompts=changed)
        self.assertEqual(writing_tools.prompt(self.root, '续写'), '只写对话')
        self.assertEqual(writing_tools.prompt(self.other, '续写'), defaults['续写'])
        with self.assertRaises(ValueError):
            self.call('prompts_save', rev=0, prompts=defaults)
        self.call('prompts_save', rev=saved['rev'], prompts=defaults)
        self.assertEqual(self.call('prompts_load')['prompts'], defaults)

    def test_knowledge_preview_isolation_and_change(self):
        doc = self.call('knowledge_upload', name='航线.md', text='雾港通往北海。\n' + '浪'*501)['docs'][0]
        self.assertEqual(doc['count'], 3)
        self.assertFalse(studio.dispatch(self.other, dict(op='knowledge_load'))['docs'])
        req = dict(n=1, mode='续写', model='模型', instruction='雾港')
        self.assertFalse(self.call('knowledge_preview', **req)['hits'])
        self.call('knowledge_settings', query='', enabled=True, limit=1, rev=0)
        preview = self.call('knowledge_preview', **req)
        self.assertEqual(preview['hits'][0]['text'], '雾港通往北海。')
        for overrides in [dict(perspective='林舟'), dict(mode='审稿'), dict(skipReferences=True)]:
            self.assertFalse(self.call('knowledge_preview', **(req | overrides))['hits'])
        self.call('knowledge_delete', id=doc['id'])
        with self.assertRaisesRegex(ValueError, '引用已变化'):
            studio.prepare_write(self.root, dict(req, referenceStamp=preview['stamp']), self.jobs.server.models)

    def test_analysis_evidence_and_stale_text(self):
        body = '第1章 港口\n\n夜雨。夜雨。\n风过码头。'
        revision = memory.save(self.root, 1, {}, body=body, revision=0)['version']
        marks = [dict(kind='伏笔', quote=q, note='暗示风暴') for q in ('港口', '夜雨。', '风过码头。', '虚构')]
        with patch.object(manuscript, '_ask', return_value=dict(marks=marks)):
            result = manuscript.run(self.root, dict(op='plot_analyze', n=1, revision=revision), {}, 5)
        self.assertEqual(result['marks'], [marks[2]])
        memory.save(self.root, 1, {}, body='改稿。', revision=revision)
        self.assertEqual(self.call('read_all')['chapters'][0]['analysis'], dict(stale=True, marks=[]))

    def test_bad_model_reply_preserves_import(self):
        manuscript.append(self.root, dict(text='风吹过码头。'))
        model = model_api.Profile('模型', 'http://127.0.0.1/v1', 'test', 0.5, 2048)
        data = dict(op='book_extract', chapters=[1], model='模型', profileRevision=model.revision)
        with patch.object(model_api, 'complete', return_value='{"outline":'):
            with self.assertRaisesRegex(ValueError, 'JSON'):
                manuscript.run(self.root, data, {'模型': model}, 5)
        self.assertEqual(studio.load(self.root, 1)['body'], '风吹过码头。')


if __name__ == '__main__':
    if sys.argv[1:2] == ['--crash']:
        crash_after_first(Path(sys.argv[2]))
    else:
        unittest.main()
