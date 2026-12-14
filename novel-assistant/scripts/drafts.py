"""每个编辑窗口独立暂存，草稿不参与正文索引、记忆和导出。"""
from contextlib import closing
import re
import sqlite3


def manage(root, data):
    op = data['op']
    folder = root / '.novel'
    path = folder / 'drafts.db'
    if folder.is_symlink() or path.is_symlink():
        raise ValueError('暂存目录不支持链接')
    with closing(sqlite3.connect(path)) as db, db:
        db.row_factory = sqlite3.Row
        db.execute("""CREATE TABLE IF NOT EXISTS drafts (
            slot TEXT PRIMARY KEY, n INTEGER, rev INTEGER, seq INTEGER, body TEXT,
            summary TEXT, facts TEXT, updated TEXT)""")
        if op == 'drafts':
            return dict(rows=[dict(r) for r in db.execute("""SELECT slot,n,rev,seq,updated,
                substr(body,1,48) AS excerpt FROM drafts ORDER BY updated DESC,rowid DESC""")])
        slot, seq = data['slot'], data['seq']
        if not re.fullmatch('[a-f0-9]{32}', slot) or type(seq) is not int or not 1 <= seq < 2**63:
            raise ValueError('草稿编号无效')
        if op == 'draft_write':
            rev = data['revision']
            fields = (data['body'], data['summary'], data['facts'])
            if type(rev) is not int or not 0 <= rev < 2**63 or not all(isinstance(s, str) for s in fields):
                raise ValueError('草稿格式无效')
            db.execute("""INSERT INTO drafts VALUES(?,?,?,?,?,?,?,CURRENT_TIMESTAMP)
                ON CONFLICT(slot) DO UPDATE SET seq=excluded.seq,body=excluded.body,
                summary=excluded.summary,facts=excluded.facts,updated=CURRENT_TIMESTAMP
                WHERE excluded.seq>seq AND n=excluded.n AND rev=excluded.rev""",
                       (slot, data['n'], rev, seq, *fields))
            return dict(ok=True)
        if op == 'draft_delete':
            found = db.execute('DELETE FROM drafts WHERE slot=? AND seq=?', (slot, seq)).rowcount
            if found:
                return dict(ok=True)
        if op == 'draft_read':
            row = db.execute('SELECT * FROM drafts WHERE slot=? AND seq=?', (slot, seq)).fetchone()
            if row:
                return dict(row)
        raise ValueError('草稿已更新或删除，请重新打开草稿箱')
