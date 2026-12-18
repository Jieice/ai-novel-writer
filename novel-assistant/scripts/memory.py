"""章节版本和有来源的故事事实。每次重放只读取各章的最后一版。"""
from contextlib import closing, contextmanager
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import sqlite3
import tempfile
from uuid import uuid4

import recall
import world
import identity
from export import chapter
from review import inspect_text


def snapshot_db(source, dest):
    # 写事务持有保留锁，另一条连接读取最近一次已提交的快照。
    with closing(sqlite3.connect(source)) as reader, closing(sqlite3.connect(dest)) as copy:
        reader.backup(copy)
        if copy.execute('PRAGMA quick_check').fetchone()[0] != 'ok':
            raise ValueError('数据库备份校验失败')


def upgrade(db, path):
    version = db.execute('PRAGMA user_version').fetchone()[0]
    if version == 1:
        return
    if version != 0:
        raise ValueError(f'不支持的数据库版本 {version}，请使用匹配的软件版本')
    if db.execute('SELECT 1 FROM sqlite_master LIMIT 1').fetchone():
        folder = path.parent / 'backups'
        folder.mkdir(exist_ok=True)
        snapshot_db(path, folder / f'pre-v1-{uuid4().hex}.db')
        if not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='versions'").fetchone():
            raise ValueError('无法识别旧版记忆库')
    db.execute('''CREATE TABLE IF NOT EXISTS versions(
        id INTEGER PRIMARY KEY, n INTEGER NOT NULL, body TEXT NOT NULL,
        facts TEXT NOT NULL, created TEXT DEFAULT CURRENT_TIMESTAMP)''')
    db.execute('CREATE INDEX IF NOT EXISTS by_chapter ON versions(n,id)')
    db.execute('''CREATE VIEW IF NOT EXISTS current AS SELECT * FROM versions
        WHERE id IN (SELECT max(id) FROM versions GROUP BY n)''')
    db.execute('SELECT id,n,body,facts,created FROM current LIMIT 0')
    db.execute('CREATE TABLE last_write(token TEXT NOT NULL)')
    db.execute('PRAGMA user_version=1')


@contextmanager
def database(root):
    if not (root / '正文卷').is_dir() or not (root / '项目文件').is_dir():
        raise ValueError('请指定包含正文卷和项目文件的作品目录')
    folder = root / '.novel'
    folder.mkdir(exist_ok=True)
    path = folder / 'story.db'
    with closing(sqlite3.connect(path)) as db:
        db.row_factory = sqlite3.Row
        # 大书连续读章节时允许 SQLite 映射前 64 MiB，超出部分照常分页读取。
        db.execute('PRAGMA mmap_size=67108864')
        with db:
            db.execute('BEGIN IMMEDIATE')
            upgrade(db, path)
            db.execute('''CREATE TABLE IF NOT EXISTS storyline_reviews(
                finding_id TEXT PRIMARY KEY,
                decision TEXT NOT NULL CHECK(decision IN ('shared', 'split')),
                updated TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)''')
        with db:
            db.execute('BEGIN IMMEDIATE')
            recover_files(root, db)
            try:
                yield db
                db.commit()
            finally:
                if db.in_transaction:
                    db.rollback()
                if (folder / 'pending.json').exists():
                    db.execute('BEGIN IMMEDIATE')
                    recover_files(root, db)


def read_bytes(path):
    if path.is_symlink():
        raise ValueError(f'不支持链接文件 {path.name}')
    return path.read_bytes() if path.exists() else None


def replace_bytes(path, data, expected):
    tmp = None
    try:
        with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as out:
            tmp = Path(out.name)
            out.write(data)
            out.flush()
            os.fsync(out.fileno())
        if read_bytes(path) != expected:
            raise ValueError(f'{path.name} 已在别处修改，请重新载入')
        if expected is None:
            os.link(tmp, path)
        else:
            os.replace(tmp, path)
    finally:
        if tmp:
            tmp.unlink(missing_ok=True)


def recover_files(root, db):
    journal = root / '.novel/pending.json'
    if not journal.exists():
        return
    data = json.loads(journal.read_text(encoding='utf8'))
    # 提交成功后即使来不及移除日志，也不能把已经提交的文件回滚。
    if not db.execute('SELECT 1 FROM last_write WHERE token=?', (data['token'],)).fetchone():
        for entry in reversed(data['files']):
            path = root / entry['path']
            if (path != root / '项目文件/连载记忆.md' and not (
                    path.parent == root / '正文卷' and re.fullmatch(r'第[1-9][0-9]*章.*[.](md|txt)', path.name, re.I))):
                raise ValueError('无法识别的待恢复文件')
            current = read_bytes(path)
            before = bytes.fromhex(entry['before']) if entry['before'] is not None else None
            if current == before:
                continue
            if current is None or sha256(current).hexdigest() != entry['after']:
                raise ValueError(f'{path.name} 在保存中断后已修改，保留现场，请核对 .novel/pending.json')
            if before is None:
                path.unlink()
            else:
                replace_bytes(path, before, current)
    journal.unlink()


def publish_files(root, db, changes):
    changes = [(p, old, new) for p, old, new in changes if old != new]
    if not changes:
        return
    token = uuid4().hex
    entries = [dict(path=p.relative_to(root).as_posix(), before=old.hex() if old is not None else None,
                    after=sha256(new).hexdigest()) for p, old, new in changes]
    db.execute('DELETE FROM last_write')
    db.execute('INSERT INTO last_write VALUES (?)', (token,))
    journal = root / '.novel/pending.json'
    replace_bytes(journal, json.dumps(dict(token=token, files=entries)).encode(), None)
    for path, before, after in changes:
        replace_bytes(path, after, before)


def validate(facts):
    if not isinstance(facts, dict):
        raise ValueError('章节事实需为 JSON 对象')
    for k, v in facts.items():
        if k == '长篇记忆':
            recall.validate(v)
            continue
        if k == '人物':
            world.validate_people(v)
            continue
        if k == '日期':
            world.calendar(v)
            if '相隔天数' in facts:
                raise ValueError('日期与相隔天数请只填一项')
            continue
        if k == '故事线' and isinstance(v, str) and v.strip():
            continue
        if k == '时刻' and world.valid_time(v):
            continue
        if k == '季节' and v in ('春', '夏', '秋', '冬'):
            continue
        if k == '相隔天数' and type(v) is int:
            continue
        if k == '叙事' and v in ('顺叙', '回忆', '穿越'):
            continue
        if k in ('规则', '规则前提') and isinstance(v, dict) and all(
                isinstance(key, str) and key.strip() and isinstance(x, str) and x.strip() for key, x in v.items()):
            continue
        if k in ('摘要', '时间', '地点') and isinstance(v, str):
            continue
        if k in ('状态', '前提', '关系', '别名', '伏笔', '认知', '知情前提') and isinstance(v, dict):
            if k == '别名' and any(not isinstance(key, str) or not key.strip() for key in v):
                raise ValueError('别名不能为空')
            if all(isinstance(x, str) and x.strip() for x in v.values()):
                continue
        if k == '收支' and isinstance(v, dict) and all(type(x) is int for x in v.values()):
            continue
        if k == '期限' and isinstance(v, dict) and all(type(x) is int and x > 0 for x in v.values()):
            continue
        raise ValueError(f'无法识别的字段或值类型 {k}')


def replay(rows, *, writing=None, storyline=None, volumes=()):
    state = {k: {} for k in ('状态', '关系', '别名', '伏笔', '认知', '余额', '期限', '人物', '规则')}
    findings, sources, timeline = [], {}, []
    clock = world.Clock()
    origins = {}
    groups, entity_index = {}, {}

    def warn(n, kind, message, conflict=False):
        findings.append(dict(chapter=n, kind=kind, message=message, conflict=conflict))

    for row in rows:
        n, facts = row['n'], json.loads(row['facts'])
        line = clock.step(n, facts, warn, review=True)
        identity.review(n, facts, state, origins, sources, groups, warn)
        identity.review_entities(n, facts, entity_index, warn)
        world.update_people(n, facts, state['人物'], origins, clock.current, warn, line)
        for need, group in [('前提', '状态'), ('知情前提', '认知'), ('规则前提', '规则')]:
            for key, value in facts.get(need, {}).items():
                if need == '前提' and world.ability(key):
                    continue
                if group == '认知':
                    if facts.get('叙事') == '回忆':
                        continue
                    old, src = line.knowledge.get(key, (None, None))
                else:
                    old = state[group].get(key)
                    src = sources.get((group, key))
                if old != value:
                    evidence = f'第{src}章记录为{old}' if src else '此前无记录'
                    kind, _ = identity.entity(need, key)
                    warn(n, kind or group, f'需要{key}为{value}，{evidence}', old is not None)
        for group in ('状态', '关系', '伏笔', '认知', '期限', '规则'):
            for key, value in facts.get(group, {}).items():
                if group == '状态' and world.ability(key):
                    continue
                if group == '认知':
                    if facts.get('叙事') != '回忆':
                        line.knowledge[key] = value, n
                    continue
                state[group][key] = value
                sources[group, key] = n
        for key, delta in facts.get('收支', {}).items():
            balance = state['余额'].get(key, 0) + delta
            state['余额'][key] = balance
            if balance < 0:
                warn(n, '收支', f'{key} 余额为 {balance}，请核对期初余额与收支')
        timeline.append(dict(chapter=n, **facts))
    notes = recall.history(timeline, volumes, warn)
    active = storyline or clock.label
    line = clock.lines.get(active, world.StoryLine())
    for name, fields in line.profiles.items():
        state['人物'][name].update(fields)
        origins[name].update(line.origins[name])
    state['状态'].update({key: v for key, (v, _) in line.abilities.items()})
    state['认知'] = {key: v for key, (v, _) in line.knowledge.items()}
    state['别名'], perspectives = identity.perspectives(timeline, warn, storyline=active)
    reminders = []
    for key, due in sorted(state['期限'].items(), key=lambda item: item[1]):
        if identity.clue_closed(state['伏笔'].get(key)):
            continue
        if writing is not None and due <= writing:
            reminders.append(dict(key=key, due=due, chapter=sources['期限', key],
                                  status='本章到期' if due == writing else '已逾期'))
        if due <= timeline[-1]['chapter']:
            warn(sources['期限', key], '伏笔', f'{key} 预计第{due}章回收，请核对')
    current = line.date if storyline else clock.current
    ages = {name: world.age(profile.get('生日'), current) for name, profile in state['人物'].items()}
    issues = [f'第{item["chapter"]}章 · {item["message"]}' for item in findings]
    return dict(notes=notes, state=state, perspectives=perspectives, issues=issues, timeline=timeline, reminders=reminders, findings=findings,
                dates=clock.events, date=current, mainDate=clock.main, origins=origins, storyline=active,
                ages={k: v for k, v in ages.items() if v is not None and v >= 0})


def volumes(db):
    if not db.execute("SELECT 1 FROM sqlite_master WHERE name='volumes'").fetchone():
        return []
    return [dict(r) for r in db.execute('SELECT first,title FROM volumes ORDER BY first')]


def overview(db):
    return replay(db.execute('SELECT n,facts FROM current ORDER BY n'), volumes=volumes(db))


def publish_memory(root, db, report, changes=()):
    lines = ['# 连载记忆', '', '由章节快照生成，请修改章节事实后重新同步。', '']
    if report['notes']:
        lines.append('## 长篇记忆')
        for item in report['notes']:
            lines.append(f"- 第{item['chapter']}章 · {item['label']} · {item['name']} · {item['status']} · {item['text']}")
        lines.append('')
    for group, items in report['state'].items():
        lines.extend([f'## {group}', ''])
        if group == '人物':
            for name, profile in items.items():
                lines.append(f'### {name}')
                lines.extend(f'- {k} · {v}（第{report["origins"][name][k]}章）' for k, v in profile.items())
        else:
            lines.extend(f'- {k} · {v}' for k, v in items.items())
    lines.append('\n## 待核对\n')
    lines.extend('- ' + item for item in report['issues'])
    lines.append('\n## 章节进度\n')
    for item in report['timeline']:
        lines.append(f"- 第{item['chapter']}章 {item.get('摘要', '待补摘要')}")
    target = root / '项目文件/连载记忆.md'
    before = read_bytes(target)
    if before is not None and not before.decode('utf-8-sig').replace(chr(13), '').startswith('# 连载记忆\n\n由章节快照生成'):
        raise ValueError('存在同名手写笔记，请先重命名连载记忆.md')
    content = ('\n'.join(lines) + '\n').encode('utf8')
    publish_files(root, db, [*changes, (target, before, content)])


def record(db, n, text, facts):
    validate(facts)
    errors = inspect_text(text, n)['errors']
    if errors:
        raise ValueError('，'.join(errors))
    encoded = json.dumps(facts, ensure_ascii=False, sort_keys=True)
    old = db.execute('SELECT * FROM versions WHERE n=? ORDER BY id DESC LIMIT 1', (n,)).fetchone()
    if old and old['body'] == text and old['facts'] == encoded:
        return old['id']
    # 删除末章后 SQLite 可能复用旧行号，旧窗口和连写任务仍会持有该版本号。
    from book_notebook import fetch
    _, floor = fetch(db, 'deleted_version')
    return db.execute('''INSERT INTO versions(id,n,body,facts)
                       VALUES(max((SELECT coalesce(max(id),0) FROM versions),?)+1,?,?,?)''',
                      (floor or 0, n, text, encoded)).lastrowid


def latest_revision(db, n):
    return db.execute('SELECT coalesce(max(id),0) FROM versions WHERE n<=?', (n,)).fetchone()[0]


def save(root, n, facts=None, *, body=None, revision=None, restore=None, expected=None,
         expected_revision=None, checkpoint=None):
    with database(root) as db:
        if revision == 0 and restore is None:
            folder = root / '正文卷'
            latest = db.execute('SELECT coalesce(max(n),0) FROM current').fetchone()[0]
            if n != latest + 1 or any(folder.glob(f'第{n}章*')):
                raise ValueError('章节已存在或章号不连续，请重新载入')
            path = folder / f'第{n}章.md'
            original = disk = None
        else:
            path = chapter(root, n)
            original = path.read_bytes()
            disk = original.decode('utf-8-sig').replace('\r\n', '\n').replace('\r', '\n')
        if expected_revision is not None and latest_revision(db, n) != expected_revision:
            raise ValueError('提取期间章节记录已更改，请重新提取')
        if expected is not None and disk != expected:
            raise ValueError('提取期间正文已更改，请重新提取')
        old = db.execute('SELECT * FROM current WHERE n=?', (n,)).fetchone()
        if revision is not None and disk is not None and (not old or old['id'] != revision or old['body'] != disk):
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
        from archives import pack
        if disk is not None or db.execute('SELECT 1 FROM versions LIMIT 1').fetchone():
            pack(root, automatic=True)
        version = record(db, n, text, facts)
        # 连写进度与正文版本共用事务，崩溃恢复后不会重复写已完成的章节。
        if checkpoint is not None:
            checkpoint(db, version)
        report = overview(db)
        changes = [(path, original, text.encode('utf8'))] if text != disk else []
        publish_memory(root, db, report, changes)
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
        if files:
            from archives import pack
            pack(root, automatic=True)
        for n, path in sorted(files.items()):
            text = path.read_text(encoding='utf-8-sig')
            if n in existing:
                if existing[n]['body'] != text:
                    raise ValueError(f'第{n}章有修改，请先单独 save')
            else:
                record(db, n, text, {})
        report = overview(db)
        publish_memory(root, db, report)
    return dict(chapters=len(files), issues=report['issues'])


def history(root, n):
    with database(root) as db:
        return [dict(r) for r in db.execute(
            'SELECT id,created,length(body) AS characters FROM versions WHERE n=? ORDER BY id DESC', (n,))]


def find_hits(db, query, aliases, until, *, per_term=None, chapters=None):
    terms = dict.fromkeys(query.split())
    if not terms:
        return
    variants = {}
    for term in terms:
        canonical = aliases.get(term, term)
        names = [name for name, target in aliases.items() if target == canonical]
        variants[term] = list(dict.fromkeys([term, canonical, *names]))
    counts = dict.fromkeys(terms, 0)
    # 每章只读一次，先匹配正文，再查事实，优先展示输入的称呼。
    for row in db.execute('SELECT n,body,facts FROM current WHERE n<=? ORDER BY n DESC', (until,)):
        if chapters is not None and row['n'] not in chapters:
            continue
        facts = row['facts']
        if chapters is not None and '长篇记忆' in facts:
            clean = json.loads(facts)
            clean.pop('长篇记忆', None)
            facts = json.dumps(clean, ensure_ascii=False)
        for term, names in variants.items():
            if per_term and counts[term] >= per_term:
                continue
            for column, source in (('body', '正文'), ('facts', '事实')):
                text = facts if column == 'facts' else row[column]
                matched = next((name for name in names if name in text), None)
                if matched:
                    pos = text.index(matched)
                    yield dict(term=term, matched=matched, chapter=row['n'], source=source,
                               excerpt=text[max(0, pos-100):pos+len(matched)+100])
                    counts[term] += 1
                    break
        if per_term and min(counts.values()) >= per_term:
            break


def search(root, query, before=None, offset=0):
    from itertools import islice
    if not isinstance(query, str) or not query.strip():
        raise ValueError('请输入关键词')
    if type(offset) is not int or not 0 <= offset < 2**63-21:
        raise ValueError('分页位置无效')
    if before is not None and not 1 <= before <= 2**63-1:
        raise ValueError('截止章号无效')
    until = before - 1 if before is not None else 2**63-1
    with database(root) as db:
        rows = db.execute('SELECT n,facts FROM current WHERE n<=? ORDER BY n', (until,))
        _, aliases = identity.cast(dict(chapter=r['n'], **json.loads(r['facts'])) for r in rows)
        hits = list(islice(find_hits(db, query, aliases, until), offset, offset + 21))
    return dict(hits=hits[:20], next_offset=offset + 20 if len(hits) > 20 else None)


def context(root, n, query='', *, storyline='主线', focus=None, budget=recall.DEFAULT):
    with database(root) as db:
        if not isinstance(storyline, str):
            raise ValueError('故事线请填文字')
        storyline = storyline.strip() or '主线'
        parts = volumes(db)
        report = replay(db.execute('SELECT n,facts FROM current WHERE n<? ORDER BY n', (n,)),
                        writing=n, storyline=storyline, volumes=parts)
        chapters = [row for row in report['timeline'] if row.get('故事线', '主线').strip() == storyline]
        start = next((i for i in range(len(chapters)-1, -1, -1) if chapters[i].get('叙事') == '穿越'), 0)
        chapters = chapters[start:]
        previous = db.execute('SELECT body FROM current WHERE n=?', (chapters[-1]['chapter'],)).fetchone() if chapters else None
        hits = list(find_hits(db, query, report['state']['别名'], n-1, per_term=5,
                              chapters={row['chapter'] for row in chapters})) if query else []
    recall.active(report, parts, n, storyline)
    groups = identity.labels(report['state']['人物'])
    if groups:
        report['同名人物'] = groups
        report['区分提示'] = '括号内是档案标记，正文用原名。分别核对人物身份、关系、认知、口吻和物品，不能确定时不要猜测。'
    tracked = identity.entity_labels(report['state'])
    if tracked:
        report['同名设定'] = tracked
        report['设定提示'] = '同类同名设定按括号内标记分别追踪，正文使用原名。按章前持有人和最新状态写作，不能确定时不要合并、转移或回收。'
    if n > 1 and (not report['timeline'] or report['timeline'][-1]['chapter'] != n-1):
        report['issues'].append(f'第{n-1}章未入库，请检查进度')
    report['timeline'] = [{k: v for k, v in row.items() if k != '长篇记忆'} for row in chapters[-3:]]
    report['dates'] = [event for event in report['dates'] if event['line'] == storyline
                       and chapters and event['chapter'] >= chapters[0]['chapter']][-3:]
    report.pop('findings')
    report.pop('perspectives')
    report['previous'] = previous['body'][-500:] if previous else ''
    report['hits'] = hits
    if focus is not None:
        return recall.pack(report, chapters, focus, budget)
    return report
