"""核对已登记的名称，按章写入新的事实版本，保留正文和旧版本。"""
import json
import re

import archives
import identity
import memory
import recall


KINDS = ('人物', '物品', '地点', '势力', '伏笔')


def names(facts):
    yield from identity.entities(facts)
    for name in facts.get('人物', {}):
        yield '人物', name
    for key, target in facts.get('别名', {}).items():
        yield '称呼', key
        yield '人物', target
    # 物品值也可能是普通状态，仅用于拦截改名冲突，不单独列为人物。
    for group in ('规则', '规则前提'):
        for key, value in facts.get(group, {}).items():
            if key.startswith('物品/'):
                yield '持有人或状态', value
    for group in ('关系', '状态', '前提', '认知', '知情前提', '收支'):
        for key, value in facts.get(group, {}).items():
            for name in identity.references(group, key, value):
                # 未分类状态也可能是普通设定，只用于碰撞检查和已登记人物的联动。
                yield ('人物' if '/' in key else '单项状态'), name


def rewrite(facts, kind, old, new):
    edits = []
    for group, values in list(facts.items()):
        if kind == '地点' and group == '地点' and values.strip() == old:
            facts[group] = new
            edits.append([group, values, new])
        if not isinstance(values, dict):
            continue
        updated = {}
        for key, value in values.items():
            dest, result = key, value
            if kind == '人物':
                if group == '人物' and key == old:
                    dest = new
                elif group == '关系':
                    parts = key.split('/')
                    if len(parts) == 2 and any(p.strip() == old for p in parts):
                        dest = '/'.join(new if p.strip() == old else p for p in parts)
                elif group in ('状态', '前提', '认知', '知情前提', '收支'):
                    if old in identity.references(group, key, value):
                        _, sep, rest = key.partition('/')
                        dest = new + sep + rest
                elif (group == '别名' or (group in ('规则', '规则前提') and key.startswith('物品/'))) and value == old:
                    result = new
            elif identity.entity(group, key) == (kind, old):
                if group in ('规则', '规则前提'):
                    dest = kind + '/' + new
                elif group == '收支':
                    owner, sep, _ = key.rpartition('/')
                    dest = owner + sep + new
                else:
                    dest = new
            elif group == '人物' and kind in ('地点', '物品'):
                field = '所在地' if kind == '地点' else '标志性道具'
                if value.get(field, '').strip() == old:
                    result = dict(value, **{field: new})
                    edits.append([f'人物 · {key} · {field}', value[field], new])
            if dest != key:
                if dest in values or dest in updated:
                    raise ValueError(f'{group}已有「{dest}」，无法覆盖')
                edits.append([group, key, dest])
            elif result != value and group != '人物':
                edits.append([group + ' · ' + key, value, result])
            updated[dest] = result
        facts[group] = updated
    return edits


def manage(root, data):
    op = data['op']
    with memory.database(root) as db:
        rows = list(db.execute('SELECT n,id,facts FROM current ORDER BY n'))
        records = [(r, json.loads(r['facts'])) for r in rows]
        catalog = {k: set() for k in (*KINDS, '称呼', '持有人或状态', '单项状态')}
        for _, facts in records:
            for kind, name in names(facts):
                if name:
                    catalog[kind].add(name)
        if op == 'organize_list':
            return {k: sorted(catalog[k]) for k in KINDS}
        kind, old, new = data['kind'], data['old'], data['new']
        if kind not in KINDS or not isinstance(old, str) or old not in catalog[kind]:
            raise ValueError('找不到原档案，请重新打开整理窗口')
        if kind == '人物' and '/' in old:
            raise ValueError('人物名含有关系分隔符，请先在世界观逐条核对')
        match = isinstance(new, str) and re.fullmatch(r'([^（）]+)(?:（([^（）]+)）)?', new)
        if (not match or not new.isprintable() or (kind != '伏笔' and '/' in new) or
                any(part != part.strip() for part in match.groups() if part)):
            raise ValueError('请填完整新名称，标记只填一次，如李明（医生）')
        if new in catalog[kind] or (kind == '人物' and (
                new in catalog['持有人或状态'] or new in catalog['单项状态'] or old in catalog['称呼'] or
                new in catalog['称呼'] or identity.base(new) in catalog['称呼'])):
            raise ValueError('新名称已有记录或涉及同名别名，请先核对以免混合档案')
        changes, preview = {}, []
        for row, facts in records:
            edits = rewrite(facts, kind, old, new)
            if edits:
                memory.validate(facts)
                n = row['n']
                summary = facts.get('摘要') or db.execute(
                    'SELECT substr(body,1,100) FROM versions WHERE id=?', (row['id'],)).fetchone()[0]
                role = facts.get('人物', {}).get(new, {}).get('身份') if kind == '人物' else None
                if role:
                    summary = f'身份为{role}。{summary}'
                preview.append(dict(n=n, line=facts.get('故事线', '主线'), edits=edits, summary=summary[:100]))
                changes[n] = facts
        stamp = recall.digest([str(root.resolve()), kind, old, new, [(r['n'], r['id']) for r in rows], preview])
        if op == 'organize_preview':
            return dict(rows=preview, stamp=stamp)
        if op != 'organize_apply' or data.get('stamp') != stamp:
            raise ValueError('章节或整理条件已变化，请重新预览')
        selected = data.get('selected')
        if (not isinstance(selected, list) or not selected or any(type(n) is not int or n not in changes for n in selected)
                or len(set(selected)) != len(selected)):
            raise ValueError('请选择预览中需要整理的章节')
        return commit_changes(root, db, rows, changes, selected)


def commit_changes(root, db, rows, changes, selected):
    bodies = {}
    versions = {r['n']: r['id'] for r in rows}
    for n in selected:
        body = db.execute('SELECT body FROM versions WHERE id=?', (versions[n],)).fetchone()[0]
        if memory.chapter(root, n).read_text(encoding='utf-8-sig') != body:
            raise ValueError(f'第{n}章正文在外部修改过，请先同步后重新预览')
        bodies[n] = body
    # 同一写事务中先校验快照，再生成所有版本；任何一步失败都回滚。
    backup = archives.pack(root)
    for n in sorted(selected):
        if memory.chapter(root, n).read_text(encoding='utf-8-sig') != bodies[n]:
            raise ValueError(f'第{n}章在备份时已修改，请重新核对')
        memory.record(db, n, bodies[n], changes[n])
    memory.publish_memory(root, db, memory.overview(db))
    return dict(backup=str(backup), count=len(selected))
