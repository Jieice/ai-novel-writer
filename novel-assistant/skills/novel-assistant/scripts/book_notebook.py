"""按作品保存的素材、排版和审稿快照，随书备份，不参与写前记忆。"""
import json
from uuid import uuid4

import memory
import team


def text(value, required=False):
    if not isinstance(value, str) or (required and not value.strip()):
        raise ValueError('请检查文字内容')
    return value


def material(data):
    if data['kind'] not in ('灵感', '对白', '场景', '人物', '年代', '其他'):
        raise ValueError('请选择素材分类')
    return dict(kind=data['kind'], title=text(data['title'], True).strip(), tags=text(data['tags']),
                content=text(data['content'], True))


def layout(data):
    item = data['layout']
    if (not isinstance(item, dict) or set(item) != {'font', 'size', 'spacing', 'center', 'goal', 'target'}
            or item['font'] not in ('宋体', '黑体', '楷体') or item['size'] not in (16, 19, 22, 25)
            or item['spacing'] not in (1.6, 2, 2.4) or type(item['center']) is not bool
            or any(type(item[k]) is not int or not 0 <= item[k] < 2**53 for k in ('goal', 'target'))):
        raise ValueError('请检查排版和目标字数，目标可留空或填非负整数')
    return item


def review(data):
    notes = data['notes']
    if not isinstance(notes, dict) or not notes or not notes.keys() <= team.REVIEWERS.keys():
        raise ValueError('请先完成审稿')
    entries = {role: dict(model=text(item['model'], True), opinion=text(item['opinion'], True))
               for role, item in notes.items()}
    return dict(body=text(data['body'], True), focus=text(data['focus']), view=text(data['view']),
                line=text(data['line'], True), notes=entries, marks={})


ACTIONS = {'materials', 'material_save', 'material_delete', 'layout', 'layout_save',
           'reviews', 'review_store', 'review_read', 'review_mark', 'review_delete'}


def ensure_table(db):
    db.execute('''CREATE TABLE IF NOT EXISTS notebook(
        scope TEXT,id TEXT,rev INTEGER,value TEXT,created TEXT DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY(scope,id))''')


def manage(root, data):
    op = data['op']
    scope = 'layout' if op.startswith('layout') else 'materials' if op.startswith('material') else f"reviews/{data['n']}"
    with memory.database(root) as db:
        ensure_table(db)
        if op in ('materials', 'reviews'):
            rows = []
            for row in db.execute('SELECT * FROM notebook WHERE scope=? ORDER BY rowid DESC', (scope,)):
                item = json.loads(row['value'])
                if op == 'reviews':
                    marks = item.pop('marks')
                    item.pop('body')
                    item['pending'] = sum(marks.get(r, {}).get('status', '待处理') == '待处理' for r in item.pop('notes'))
                rows.append(dict(id=row['id'], rev=row['rev'], created=row['created'], **item))
            return dict(rows=rows)
        key = 'layout' if scope == 'layout' else data.get('id')
        if key is not None:
            text(key, True)
        row = db.execute('SELECT * FROM notebook WHERE scope=? AND id=?', (scope, key)).fetchone()
        rev = row['rev'] if row else 0
        if op == 'layout':
            return dict(rev=rev, layout=json.loads(row['value']) if row else {})
        if op == 'review_read' and row:
            return dict(id=key, rev=rev, created=row['created'], **json.loads(row['value']))
        if ((not row and op not in ('layout_save', 'review_store', 'material_save'))
                or (key is not None and scope != 'layout' and not row)
                or (row and op == 'review_store') or rev != data.get('rev', 0)):
            raise ValueError('记录已更新或删除，请重新打开核对')
        if op.endswith('_delete'):
            db.execute('DELETE FROM notebook WHERE scope=? AND id=?', (scope, key))
            return dict(ok=True)
        if op == 'review_mark':
            item = json.loads(row['value'])
            role, status = data['role'], data['status']
            if role not in item['notes'] or status not in ('待处理', '已修改', '保留原文'):
                raise ValueError('请检查审稿角色和处理状态')
            item['marks'][role] = dict(status=status, memo=text(data['memo']))
        else:
            item = {'material_save': material, 'layout_save': layout, 'review_store': review}[op](data)
        key = key or uuid4().hex
        db.execute('''INSERT INTO notebook(scope,id,rev,value) VALUES(?,?,?,?)
                   ON CONFLICT(scope,id) DO UPDATE SET rev=excluded.rev,value=excluded.value''',
                   (scope, key, rev+1, json.dumps(item, ensure_ascii=False)))
        return dict(id=key, rev=rev+1)


def fetch(db, scope, key='current'):
    ensure_table(db)
    row = db.execute('SELECT rev,value FROM notebook WHERE scope=? AND id=?', (scope, key)).fetchone()
    return (row['rev'], json.loads(row['value'])) if row else (0, None)


def store(db, scope, value, rev, key='current'):
    current, _ = fetch(db, scope, key)
    if type(rev) is not int or current != rev:
        raise ValueError('记录已在其他窗口更新，请重新打开核对')
    db.execute('''INSERT INTO notebook(scope,id,rev,value) VALUES(?,?,?,?)
               ON CONFLICT(scope,id) DO UPDATE SET rev=excluded.rev,value=excluded.value''',
               (scope, key, rev + 1, json.dumps(value, ensure_ascii=False)))
    return rev + 1
