"""章节版本和有来源的故事事实。每次重放只读取各章的最后一版。"""
from contextlib import closing, contextmanager
import json
import os
from pathlib import Path
import re
import sqlite3
import tempfile

from export import chapter
from review import inspect_text


@contextmanager
def database(root):
    if not (root / '正文卷').is_dir() or not (root / '项目文件').is_dir():
        raise ValueError('请指定包含正文卷和项目文件的作品目录')
    folder = root / '.novel'
    folder.mkdir(exist_ok=True)
    with closing(sqlite3.connect(folder / 'story.db')) as db:
        db.row_factory = sqlite3.Row
        db.executescript('''
            CREATE TABLE IF NOT EXISTS versions(
                id INTEGER PRIMARY KEY, n INTEGER NOT NULL, body TEXT NOT NULL,
                facts TEXT NOT NULL, created TEXT DEFAULT CURRENT_TIMESTAMP);
            CREATE INDEX IF NOT EXISTS by_chapter ON versions(n,id);
            CREATE VIEW IF NOT EXISTS current AS SELECT * FROM versions
              WHERE id IN (SELECT max(id) FROM versions GROUP BY n);
        ''')
        with db:
            db.execute('BEGIN IMMEDIATE')
            yield db


def replace_text(path, text):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False, mode='w', encoding='utf8') as out:
        tmp = Path(out.name)
        out.write(text)
    try:
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def validate(facts):
    if not isinstance(facts, dict):
        raise ValueError('章节事实需为 JSON 对象')
    for k, v in facts.items():
        if k in ('摘要', '时间', '地点') and isinstance(v, str):
            continue
        if k in ('状态', '前提', '关系', '伏笔', '认知', '知情前提') and isinstance(v, dict):
            if all(isinstance(x, str) and x.strip() for x in v.values()):
                continue
        if k == '收支' and isinstance(v, dict) and all(type(x) is int for x in v.values()):
            continue
        if k == '期限' and isinstance(v, dict) and all(type(x) is int and x > 0 for x in v.values()):
            continue
        raise ValueError(f'无法识别的字段或值类型 {k}')


def replay(rows):
    state = {k: {} for k in ('状态', '关系', '伏笔', '认知', '余额', '期限')}
    issues, sources, timeline = [], {}, []
    for row in rows:
        n, facts = row['n'], json.loads(row['facts'])
        for need, group in [('前提', '状态'), ('知情前提', '认知')]:
            for key, value in facts.get(need, {}).items():
                old = state[group].get(key)
                if old != value:
                    src = sources.get((group, key))
                    evidence = f'第{src}章记录为{old}' if src else '此前无记录'
                    issues.append(f'第{n}章需要{key}为{value}，{evidence}')
        for group in ('状态', '关系', '伏笔', '认知', '期限'):
            for key, value in facts.get(group, {}).items():
                state[group][key] = value
                sources[group, key] = n
        for key, delta in facts.get('收支', {}).items():
            balance = state['余额'].get(key, 0) + delta
            state['余额'][key] = balance
            if balance < 0:
                issues.append(f'第{n}章 {key} 余额为 {balance}，请核对期初余额与收支')
        timeline.append(dict(chapter=n, **facts))
    for key, due in state['期限'].items():
        if due <= timeline[-1]['chapter'] and state['伏笔'].get(key) != '已回收':
            issues.append(f'{key} 预计第{due}章回收，请核对')
    return dict(state=state, issues=issues, timeline=timeline)


def overview(db):
    return replay(db.execute('SELECT n,facts FROM current ORDER BY n'))


def publish_memory(root, report):
    lines = ['# 连载记忆', '', '由章节快照生成，请修改章节事实后重新同步。', '']
    for group, items in report['state'].items():
        lines.extend([f'## {group}', ''])
        lines.extend(f'- {k} · {v}' for k, v in items.items())
    lines.append('\n## 待核对\n')
    lines.extend('- ' + item for item in report['issues'])
    lines.append('\n## 章节进度\n')
    for item in report['timeline']:
        lines.append(f"- 第{item['chapter']}章 {item.get('摘要', '待补摘要')}")
    target = root / '项目文件/连载记忆.md'
    if target.exists() and not target.read_text(encoding='utf-8-sig').startswith('# 连载记忆\n\n由章节快照生成'):
        raise ValueError('存在同名手写笔记，请先重命名连载记忆.md')
    replace_text(target, '\n'.join(lines) + '\n')


def record(db, n, text, facts):
    validate(facts)
    errors = inspect_text(text, n)['errors']
    if errors:
        raise ValueError('，'.join(errors))
    encoded = json.dumps(facts, ensure_ascii=False, sort_keys=True)
    old = db.execute('SELECT * FROM current WHERE n=?', (n,)).fetchone()
    if old and old['body'] == text and old['facts'] == encoded:
        return old['id']
    return db.execute('INSERT INTO versions(n,body,facts) VALUES(?,?,?)', (n, text, encoded)).lastrowid


def save(root, n, facts=None, *, body=None, revision=None, restore=None, expected=None):
    with database(root) as db:
        path = chapter(root, n)
        disk = path.read_text(encoding='utf-8-sig')
        if expected is not None and disk != expected:
            raise ValueError('提取期间正文已更改，请重新提取')
        old = db.execute('SELECT * FROM current WHERE n=?', (n,)).fetchone()
        if revision is not None and (not old or old['id'] != revision or old['body'] != disk):
            raise ValueError('章节已在别处修改，请先保存手中草稿并重新加载')
        if restore is not None:
            target = db.execute('SELECT * FROM versions WHERE n=? AND id=?', (n, restore)).fetchone()
            if not target:
                raise ValueError('该章没有这个版本')
            if disk != old['body']:
                raise ValueError('磁盘有未入库修改，请先执行 save')
            body, facts = target['body'], json.loads(target['facts'])
        text = disk if body is None else body
        if facts is None:
            if old and old['body'] != text and json.loads(old['facts']):
                raise ValueError('正文已改，请用 --facts 提交复核后的事实，或用空对象清空')
            facts = json.loads(old['facts']) if old else {}
        version = record(db, n, text, facts)
        report = overview(db)
        publish_memory(root, report)
        if text != disk:
            replace_text(path, text)
    return dict(version=version, issues=report['issues'])


def sync(root):
    with database(root) as db:
        files = {}
        for path in (root / '正文卷').iterdir():
            match = re.match(r'第([1-9]\d*)章', path.name)
            if match and path.suffix.lower() in ('.md', '.txt') and path.is_file():
                n = int(match[1])
                if n in files or path.is_symlink():
                    raise ValueError(f'第{n}章重名或指向链接')
                files[n] = path
        existing = {r['n']: r for r in db.execute('SELECT * FROM current')}
        missing = existing.keys() - files.keys()
        if missing:
            raise ValueError(f'已入库正文缺失，请检查章号 {sorted(missing)}')
        for n, path in sorted(files.items()):
            text = path.read_text(encoding='utf-8-sig')
            if n in existing:
                if existing[n]['body'] != text:
                    raise ValueError(f'第{n}章有修改，请先单独 save')
            else:
                record(db, n, text, {})
        report = overview(db)
        publish_memory(root, report)
    return dict(chapters=len(files), issues=report['issues'])


def history(root, n):
    with database(root) as db:
        return [dict(r) for r in db.execute(
            'SELECT id,created,length(body) AS characters FROM versions WHERE n=? ORDER BY id DESC', (n,))]


def context(root, n, query=''):
    with database(root) as db:
        report = replay(db.execute('SELECT n,facts FROM current WHERE n<? ORDER BY n', (n,)))
        previous = db.execute('SELECT body FROM current WHERE n=?', (n-1,)).fetchone()
        hits = []
        for term in dict.fromkeys(query.split()):
            for row in db.execute('''SELECT n,body,facts FROM current WHERE n<? AND
                    (instr(body,?) OR instr(facts,?)) ORDER BY n DESC LIMIT 5''', (n, term, term)):
                pos = row['body'].find(term)
                quote = row['body'][max(0,pos-100):pos+len(term)+100] if pos >= 0 else row['facts']
                hits.append(dict(term=term, chapter=row['n'], excerpt=quote))
    report['timeline'] = report['timeline'][-3:]
    report['previous'] = previous['body'][-500:] if previous else ''
    if n > 1 and not previous:
        report['issues'].append(f'第{n-1}章未入库，请检查进度')
    report['hits'] = hits
    return report
