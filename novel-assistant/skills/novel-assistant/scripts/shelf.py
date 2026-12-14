"""本机最近打开的作品，浏览书架时不读取书稿。"""
from contextlib import contextmanager
import json
import os
import time

from editorial import stats
from lexicon import storage


@contextmanager
def library():
    with storage() as db:
        db.execute('''CREATE TABLE IF NOT EXISTS shelf (
            key TEXT PRIMARY KEY, path TEXT, title TEXT, genre TEXT,
            chapters INTEGER, words INTEGER, opened INTEGER)''')
        yield db


def entries():
    with library() as db:
        return list(db.execute('SELECT path,title,genre,chapters,words,opened FROM shelf ORDER BY opened DESC'))


def remember(book, previous=None, *, refresh=False):
    book = book.resolve()
    key = os.path.normcase(str(book))
    progress = stats(book)
    counts = progress['章节数'], progress['总字数']
    with library() as db:
        if refresh:
            db.execute('UPDATE shelf SET chapters=?,words=? WHERE key=?', (*counts, key))
            return
        try:
            config = json.loads((book / '项目文件/作品.json').read_text(encoding='utf-8-sig'))
            title = str(config.get('title') or book.name)
            genre = str(config.get('genre') or '通用')
        except (OSError, ValueError, AttributeError):
            title, genre = book.name, '通用'
        if previous:
            db.execute('DELETE FROM shelf WHERE key=?', (os.path.normcase(str(previous)),))
        db.execute('INSERT OR REPLACE INTO shelf VALUES (?,?,?,?,?,?,?)',
                   (key, str(book), title, genre, *counts, time.time_ns()))


def forget(book):
    with library() as db:
        db.execute('DELETE FROM shelf WHERE key=?', (os.path.normcase(str(book)),))
