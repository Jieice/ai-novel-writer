from contextlib import closing
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

SCRIPTS = Path(__file__).resolve().parents[1] / 'scripts'
sys.path.insert(0, str(SCRIPTS))
import memory
from novel import init
from studio import dispatch


class ReliabilityTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.book = Path(tmp.name) / '灯塔'
        init(self.book, '通用', '第三人称')
        self.note = self.book / '项目文件/连载记忆.md'
        self.body = self.book / '正文卷/第1章.md'
        self.db = self.book / '.novel/story.db'

    def write(self, body, revision=0):
        return dispatch(self.book, dict(op='save', n=1, body=body, facts={'摘要': body}, revision=revision))

    def test_separate_drafts_survive_reload_and_out_of_order_writes(self):
        import zipfile
        from archives import backup
        dispatch(self.book, dict(op='load'))
        draft = dict(op='draft_write', n=1, revision=0, seq=2, slot='a'*32,
                     body='草稿甲', summary='未写完', facts='{')
        dispatch(self.book, draft)
        dispatch(self.book, dict(draft, body='过期', seq=1))
        dispatch(self.book, dict(draft, body='草稿乙', slot='b'*32))
        self.assertFalse(self.body.exists())
        self.assertEqual(memory.history(self.book, 1), [])
        self.assertEqual(len(dispatch(self.book, dict(op='drafts', n=1))['rows']), 2)
        self.write('正式稿')
        self.assertEqual(dispatch(self.book, dict(draft, op='draft_read'))['body'], '草稿甲')
        with self.assertRaises(ValueError):
            dispatch(self.book, dict(draft, op='draft_delete', seq=1))
        dispatch(self.book, dict(draft, op='draft_delete'))
        self.assertEqual(dispatch(self.book, dict(op='drafts', n=1))['rows'][0]['excerpt'], '草稿乙')
        with zipfile.ZipFile(backup(self.book)) as pack:
            self.assertNotIn('.novel/drafts.db', pack.namelist())
        self.assertEqual(self.body.read_text(encoding='utf8'), '正式稿')

    def test_export_book_range_and_no_partial_files(self):
        self.write('**潮起。**')
        dispatch(self.book, dict(op='save', n=2, body='# 第2章 归港\n船到了。', facts={'摘要': '私密笔记'}, revision=0))
        req = dict(op='export_book', n=2, mode='single')
        first = Path(dispatch(self.book, req)['path'])
        self.assertEqual(first.read_text(encoding='utf8').strip().split(), ['第1章', '潮起。', '第2章', '归港', '船到了。'])
        again = Path(dispatch(self.book, req)['path'])
        self.assertNotEqual(first, again)
        split = Path(dispatch(self.book, dict(req, first=2, mode='split'))['path'])
        self.assertEqual([file.name for file in split.iterdir()], ['002 第2章.txt'])
        for values in (dict(first=True), dict(first=2,last=1), dict(last=3), dict(mode='bad')):
            with self.assertRaises(ValueError):
                dispatch(self.book, dict(req, **values))
        self.assertEqual(len(list((self.book / '导出').iterdir())), 3)

    def test_volumes_are_reversible_and_backed_up(self):
        from archives import backup, recover
        self.write('渡船。')
        dispatch(self.book, dict(op='save', n=2, body='码头。', facts={}, revision=0))
        req = dict(op='save_volumes', n=2, before=[], volumes=[dict(first=2, title='夜航'), dict(first=1, title='渡口')])
        expected = req['volumes'][::-1]
        self.assertEqual(dispatch(self.book, req)['volumes'], expected)
        with self.assertRaises(ValueError):
            dispatch(self.book, dict(req, volumes=[]))
        for first in (True, 0, 3, 1):
            with self.assertRaises(ValueError):
                dispatch(self.book, dict(req, before=expected, volumes=[expected[0],dict(first=first,title='归航')]))
        self.assertEqual(dispatch(self.book, dict(op='load'))['volumes'], expected)
        copy = self.book.parent / '恢复'
        recover(Path(backup(self.book)), copy)
        self.assertEqual(dispatch(copy, dict(op='load'))['volumes'], expected)
        self.assertEqual(dispatch(self.book, dict(req, before=expected, volumes=[]))['volumes'], [])
        self.assertEqual(len(memory.history(self.book, 1)), 1)
        self.assertEqual(self.body.read_text(encoding='utf8'), '渡船。')

    def test_failed_creation_leaves_no_chapter(self):
        self.note.write_text('手写笔记', encoding='utf8')
        with self.assertRaises(ValueError):
            self.write('潮起。')
        self.assertFalse(self.body.exists())
        self.assertEqual(self.note.read_text(encoding='utf8'), '手写笔记')
        self.assertEqual(memory.history(self.book, 1), [])

    def test_failed_replace_keeps_old_memory_and_body(self):
        revision = self.write('潮起。')['revision']
        old = self.note.read_bytes()
        replace = os.replace

        def blocked(src, dest):
            if Path(dest) == self.body:
                raise PermissionError('文件占用')
            replace(src, dest)

        with patch('os.replace', blocked), self.assertRaises(PermissionError):
            self.write('潮落。', revision)
        self.assertEqual(self.note.read_bytes(), old)
        self.assertEqual(self.body.read_text(encoding='utf8'), '潮起。')
        self.assertEqual(memory.context(self.book, 2)['previous'], '潮起。')

    def test_upgrade_backed_up_and_future_version_refused(self):
        self.db.parent.mkdir()
        with closing(sqlite3.connect(self.db)) as db:
            db.execute('CREATE TABLE versions(id INTEGER PRIMARY KEY, n INTEGER NOT NULL, body TEXT NOT NULL, facts TEXT NOT NULL, created TEXT DEFAULT CURRENT_TIMESTAMP)')
            db.execute("INSERT INTO versions(n,body,facts) VALUES(1,'旧稿','{}')")
            db.commit()
        self.assertEqual(memory.context(self.book, 2)['previous'], '旧稿')
        snapshot, = self.db.parent.glob('backups/pre-v1-*.db')
        with closing(sqlite3.connect(snapshot)) as db:
            self.assertEqual(db.execute('PRAGMA user_version').fetchone()[0], 0)
            self.assertEqual(db.execute('SELECT body FROM versions').fetchone()[0], '旧稿')
        with closing(sqlite3.connect(self.db)) as db:
            self.assertEqual(db.execute('PRAGMA user_version').fetchone()[0], 1)
            db.execute('PRAGMA user_version=99')
        with self.assertRaisesRegex(ValueError, '版本'):
            memory.sync(self.book)

    def test_failed_migration_rolls_back(self):
        self.db.parent.mkdir()
        with closing(sqlite3.connect(self.db)) as db:
            db.execute('CREATE TABLE versions(id INTEGER PRIMARY KEY, n INTEGER)')
        with self.assertRaises((sqlite3.Error, ValueError)):
            memory.history(self.book, 1)
        with closing(sqlite3.connect(self.db)) as db:
            self.assertEqual(db.execute('PRAGMA user_version').fetchone()[0], 0)
            self.assertEqual(db.execute('SELECT name FROM sqlite_master').fetchall(), [('versions',)])

    def test_interrupted_save_recovers_on_reopen(self):
        self.write('潮起。')
        original = self.note.read_bytes()
        script = """
import os, sys
from pathlib import Path
from studio import dispatch
replace = os.replace
def stop(src, dest):
    replace(src, dest)
    if Path(dest).name == '连载记忆.md':
        os._exit(17)
os.replace = stop
dispatch(Path(sys.argv[1]), dict(op='save', n=1, body='潮落。', facts={'摘要':'潮落。'}, revision=1))
"""
        result = subprocess.run([sys.executable, '-X', 'utf8', '-c', script, str(self.book)], cwd=SCRIPTS)
        self.assertEqual(result.returncode, 17)
        self.assertEqual(dispatch(self.book, dict(op='load'))['body'], '潮起。')
        self.assertEqual(self.body.read_text(encoding='utf8'), '潮起。')
        self.assertEqual(self.note.read_bytes(), original)

    def test_backup_round_trip(self):
        self.write('潮起。')
        self.write('潮落。', 1)
        note = self.book / '项目文件/笔记.md'
        note.write_text('线索', encoding='utf8')
        dest = self.book.parent / '恢复'
        cli = [sys.executable, '-X', 'utf8', str(SCRIPTS / 'novel.py')]
        subprocess.run(cli + ['backup', str(self.book)], check=True, capture_output=True)
        folder = self.db.parent / 'backups'
        archive, = folder.glob('manual-*.zip')
        self.assertEqual(len(list(folder.glob('auto-*.zip'))), 1)
        cmd = cli + ['recover', str(archive), str(dest)]
        subprocess.run(cmd, check=True, capture_output=True)
        self.assertEqual(memory.context(dest, 2)['previous'], '潮落。')
        self.assertEqual((dest / '项目文件/笔记.md').read_text(encoding='utf8'), '线索')
        self.assertEqual(len(memory.history(dest, 1)), 2)
        memory.save(dest, 1, restore=1)
        self.assertEqual(subprocess.run(cmd, capture_output=True).returncode, 3)
        self.assertEqual(memory.context(dest, 2)['previous'], '潮起。')
        self.assertEqual(memory.context(self.book, 2)['previous'], '潮落。')
        archive.write_bytes(archive.read_bytes()[:32])
        other = self.book.parent / '损坏'
        self.assertEqual(subprocess.run(cmd[:-1] + [str(other)], capture_output=True).returncode, 3)
        self.assertFalse(other.exists())

    def test_competing_edits_have_one_winner(self):
        from concurrent.futures import ThreadPoolExecutor
        revision = self.write('原稿')['revision']
        with ThreadPoolExecutor(max_workers=2) as workers:
            attempts = [workers.submit(self.write, text, revision) for text in ('改稿甲', '改稿乙')]
        winners = [job.result()['body'] for job in attempts if job.exception() is None]
        self.assertEqual(len(winners), 1)
        self.assertEqual(sum(isinstance(job.exception(), ValueError) for job in attempts), 1)
        self.assertEqual(self.body.read_text(encoding='utf8'), winners[0])
        self.assertEqual(memory.context(self.book, 2)['previous'], winners[0])
        self.assertIn(winners[0], self.note.read_text(encoding='utf8'))

    def test_extraction_does_not_override_concurrent_facts(self):
        import editorial
        self.write('原稿')
        script = """
import sys, json
from pathlib import Path
from memory import save
save(Path(sys.argv[1]), 1, {'摘要':'人工修正'})
print(json.dumps({'摘要':'模型建议'}))
"""
        cfg = {'记录员': [sys.executable, '-X', 'utf8', '-c',
                       'import sys; sys.path.insert(0,sys.argv[2]);' + script, str(self.book), str(SCRIPTS)]}
        with self.assertRaisesRegex(ValueError, '提取'):
            editorial.extract(self.book, 1, cfg)
        self.assertEqual(memory.context(self.book, 2)['timeline'][0]['摘要'], '人工修正')
