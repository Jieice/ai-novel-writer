"""全书记忆按正式版本重建。只有作者选定的原文范围随书保存。"""
import json
import re

import identity
import memory
import organize
import recall
import story_arcs


LINKS = ('真名', '化名', '前世', '转世', '伪装身份', '伪装')


def entries(facts):
    for group, value in facts.items():
        if group == '人物':
            for name, profile in value.items():
                for field, detail in profile.items():
                    yield [group, name, field], detail
        elif group == '长篇记忆':
            for i, note in enumerate(value):
                yield [group, i], note['范围'] + ' · ' + note['名称'] + ' · ' + note['操作'] + ' · ' + note['内容']
        elif isinstance(value, dict):
            for key, detail in value.items():
                yield [group, key], detail
        elif group != 'chapter':
            yield [group], value


def references(path, value):
    if len(path) < 2 or path[0] == '长篇记忆':
        return []
    return identity.references(path[0], path[1], value)


def possession_hints(rows, timeline, known, aliases):
    # 只提示连续原句里的明确动作。跳过同名、回忆和本章已有交接记录的物品。
    names = {identity.base(p) for p in known}
    ambiguous = identity.labels(known)
    items = {name for facts in timeline for kind, name in identity.entities(facts) if kind == '物品'}
    if not names or not items:
        return
    marked = identity.labels(items)
    items.update(marked)
    name_lengths = sorted(set(map(len, names)), reverse=True)
    item_lengths = sorted(set(map(len, items)), reverse=True)
    pattern = re.compile(r'(?:又从怀里|从怀里|再次|又)?(?:掏出|拿出|取出|举起|握着|戴着)了?')
    held = {}
    for row, facts in zip(rows, timeline):
        changes = {key[3:]: value for key, value in facts.get('规则', {}).items() if key.startswith('物品/') and key[3:]}
        if held and facts.get('叙事', '顺叙') == '顺叙':
            body = row['body'].replace('\r\n', '\n').replace('\r', '\n')
            for hit in pattern.finditer(body):
                a, b = hit.span()
                name = next((body[a-i:a] for i in name_lengths if i <= a and body[a-i:a] in names), None)
                if not name or name in ambiguous:
                    continue
                item = next((body[b:b+i] for i in item_lengths if body[b:b+i] in items), None)
                if not item or item in changes or item in marked or item not in held:
                    continue
                owner, source, line = held[item]
                if line == facts.get('故事线', '主线') and owner != aliases.get(name, name):
                    yield dict(n=row['n'], kind='物品', record=None, span=[a-len(name), b+len(item)],
                               message=f'原文提及「{name}{hit[0]}{item}」，第{source}章登记为「{owner}」，请核对流转。')
        for key, value in changes.items():
            if facts.get('叙事') == '回忆' or value in ambiguous:
                held.pop(key, None)
            elif value in known or value in ('已毁', '丢失', '已丢失', '遗失'):
                held[key] = aliases.get(value, value), row['n'], facts.get('故事线', '主线')
            else:
                held.pop(key, None)


def has_pins(db):
    return db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='source_pins'").fetchone()


def catalog(root):
    with memory.database(root) as db:
        report = memory.overview(db)
        manual = story_arcs.manual_links(db)
        volumes = memory.volumes(db)
        rows = list(db.execute('SELECT n,id,body FROM current ORDER BY n'))
        versions = {r['n']: r['id'] for r in rows}
        pins = set()
        if has_pins(db):
            pins = set(map(tuple, db.execute('SELECT revision,path FROM source_pins JOIN current ON id=revision')))
        convergence = story_arcs.convergence_rows(db, versions)
    timeline = report['timeline']
    state = report['state']
    people = set(state['人物'])
    known = people | {a for a, target in state['别名'].items() if target in people}
    issues, records, links, items, clues = [], [], [], {}, {}
    issues.extend(possession_hints(rows, timeline, known, state['别名']))
    last = timeline[-1]['chapter'] if timeline else 0

    def flag(kind, message, record=None):
        issues.append(dict(kind=kind, message=message, n=n, record=record))

    for row in timeline:
        n = row['chapter']
        if not any(entries(row)):
            flag('遗漏', '尚未登记任何章节事实，可打开本章提取记忆。')
        for path, value in entries(row):
            group, key = path[0], path[1] if len(path) > 1 else ''
            index = len(records)
            records.append(dict(n=n, line=row.get('故事线', '主线'), path=path, value=value,
                                pinned=(versions[n], recall.encoded(path)) in pins))
            if group in ('关系', '别名', '认知', '知情前提') or (group == '收支' and '/' in key):
                for person in sorted(set(references(path, value)) - known):
                    if person:
                        flag('失效关联', f'「{person}」没有可确认的人物档案，请核对{group}。', index)
            if group == '别名' or (group == '人物' and path[2] == '身份') or (group == '关系' and value in LINKS):
                links.append(index)
            if group in ('规则', '规则前提') and key.startswith('物品/'):
                name = key.split('/', 1)[1]
                item = items.setdefault(name, dict(name=name, current='', history=[]))
                if group == '规则前提':
                    if key not in row.get('规则', {}):
                        item['history'].append(dict(record=index, previous=item['current'], requires=value))
                    continue
                previous = item['current']
                item['history'].append(dict(record=index, previous=previous, requires=row.get('规则前提', {}).get(key)))
                if previous in ('已毁', '损坏', '已损坏', '丢失', '已丢失', '遗失') and value in known:
                    flag('物品', f'「{name}」从{previous}变为{value}持有，请核对找回或修复经过。', index)
                item['current'] = value
            if group in ('伏笔', '期限'):
                clue = clues.setdefault(key, dict(name=key, history=[], first=None, last=None, stage='', stages=[]))
                clue['history'].append(index)
                if group == '伏笔':
                    stage = identity.clue_stage(value)
                    closed = stage in identity.CLUE_CLOSED
                    if not clue['first'] and closed:
                        label = '废弃' if stage == '已废弃' else '回收'
                        flag('遗漏', f'「{key}」{label}前没有埋入记录。', index)
                    if not clue['first'] or (identity.clue_closed(clue.get('value')) and not closed):
                        clue['first'] = n
                    clue['value'] = value
                    clue['stage'] = stage
                    clue['last'] = n
                    clue['stages'].append(dict(n=n, stage=stage, value=value, record=index))
    for clue in clues.values():
        name = clue['name']
        due = state['期限'].get(name)
        clue['due'] = due
        index = clue['history'][-1]
        n = records[index]['n']
        if not clue['first']:
            clue['status'] = '缺少埋入'
            clue['stage'] = '缺少埋入'
            flag('失效关联', f'「{name}」只有期限，没有伏笔记录。', index)
        elif clue['stage'] == '已回收':
            clue['status'] = '已回收'
            clue['due'] = None
        elif clue['stage'] == '已废弃':
            clue['status'] = '已废弃'
            clue['due'] = None
        elif not due:
            clue['status'] = '未设期限'
            flag('遗漏', f'「{name}」尚未设置回收期限。', index)
        else:
            clue['status'] = '已逾期' if due < last else '本章到期' if due == last else '待回收'
        clue['closed'] = clue['status'] in ('已回收', '已废弃')
        clue['dormant'] = 0 if clue['closed'] or not clue['last'] else max(0, last - clue['last'])
    for finding in report['findings']:
        n = finding['chapter']
        flag('冲突' if finding['conflict'] else finding['kind'], finding['message'])
    causes = list(story_arcs.dependencies(timeline, versions, manual))
    return dict(causes=causes, cause_graph=story_arcs.cause_graph(timeline, causes), convergence=convergence,
                growth=story_arcs.growth(timeline, records), digest=story_arcs.digest(timeline, rows, volumes, report['dates']),
                versions=versions, records=records, links=links, aliases=state['别名'],
                items=list(items.values()), clues=list(clues.values()), issues=issues)


def current(db, data):
    row = db.execute('SELECT id,body,facts FROM current WHERE n=?', (data['n'],)).fetchone()
    if not row or type(data.get('revision')) is not int or data['revision'] != row['id']:
        raise ValueError('来源章节已变化，请刷新记忆中心')
    return row, json.loads(row['facts'])


def source(root, data):
    with memory.database(root) as db:
        row, facts = current(db, data)
        path = data['path']
        if not any(p == path for p, _ in entries(facts)):
            raise ValueError('找不到原记录')
        body = row['body'].replace('\r\n', '\n').replace('\r', '\n')
        key = (row['id'], recall.encoded(path))
        if not has_pins(db) and (data['op'] != 'ledger_pin' or data.get('clear') is True):
            return dict(body=body, pin=None)
        if data['op'] == 'ledger_pin':
            if data.get('clear') is True:
                db.execute('DELETE FROM source_pins WHERE revision=? AND path=?', key)
            else:
                start, stop = data['start'], data['stop']
                if (type(start) is not int or type(stop) is not int or not 0 <= start < stop <= len(body)
                        or not body[start:stop].strip() or body[start:stop] != data.get('quote')):
                    raise ValueError('请在本章原文中重新选择摘录')
                db.execute('''CREATE TABLE IF NOT EXISTS source_pins(
                    revision INTEGER, path TEXT, start INTEGER, stop INTEGER, PRIMARY KEY(revision,path))''')
                db.execute('INSERT OR REPLACE INTO source_pins VALUES(?,?,?,?)', (*key, start, stop))
        pin = db.execute('SELECT start,stop FROM source_pins WHERE revision=? AND path=?', key).fetchone()
        return dict(body=body, pin=list(pin) if pin else None)


def slots(facts, name):
    for path, value in entries(facts):
        for i, person in enumerate(references(path, value)):
            if person == name:
                yield dict(path=path, value=value, side=i)


def split(facts, data, aliases):
    old = data['old']
    if not isinstance(old, str) or not old.strip() or '/' in old or old in aliases:
        raise ValueError('请先核对姓名与别名指向')
    parts = list(slots(facts, old))
    choices = data['choices']
    if not parts or not isinstance(choices, list) or len(parts) != len(choices):
        raise ValueError('请重新读取本章归属')
    edits, changes = [], {}
    for item, tag in zip(parts, choices):
        if tag == '':
            continue
        if (not isinstance(tag, str) or not tag.isprintable() or tag != tag.strip() or
                not re.fullmatch(r'[^/（）]+', tag)):
            raise ValueError('区分标记不能含括号、斜杠或首尾空格')
        new = identity.base(old) + '（' + tag + '）'
        if new == old:
            continue
        if new in aliases or identity.base(old) in aliases:
            raise ValueError('该名称与别名冲突，请先核对')
        path, side = item['path'], item['side']
        group, key = path[:2]
        if group == '人物':
            field = path[2]
            profile = facts[group].setdefault(new, {})
            if field in profile:
                raise ValueError(f'「{new}」已有{field}，请先核对')
            profile[field] = facts[group][old].pop(field)
            if not facts[group][old]:
                del facts[group][old]
        elif group in ('别名', '规则', '规则前提'):
            facts[group][key] = new
        else:
            dest = changes.setdefault((group, key), key.split('/'))
            if group == '关系' and len(dest) != 2:
                raise ValueError('请先修正关系格式')
            dest[side] = new
        label = ' · '.join(path) + (' · 第%d人' % (side+1) if group == '关系' else '')
        edits.append([label, old, new])
    for (group, key), parts in changes.items():
        dest = '/'.join(parts)
        if dest in facts[group] or (group == '关系' and parts[0].strip() == parts[1].strip()):
            raise ValueError(f'「{dest}」重复或指向自己，请重新分配')
        facts[group][dest] = facts[group].pop(key)
    return edits


def repair(facts, data):
    path, value = data['path'], data['value']
    if not any(p == path for p, _ in entries(facts)) or path[0] == '长篇记忆':
        raise ValueError('该项请在世界观中编辑')
    target = facts
    for key in path[:-1]:
        target = target[key]
    key = path[-1]
    old = target[key]
    if not isinstance(value, str) or not value.strip():
        raise ValueError('请填写修正值')
    if type(old) is int:
        if not re.fullmatch(r'[+-]?[0-9]+', value) or abs(int(value)) > 2**53-1:
            raise ValueError('请填写可精确表示的整数')
        value = int(value)
    dest = data.get('key', key)
    if dest != key:
        if len(path) != 2 or not isinstance(dest, str) or not dest.strip() or dest != dest.strip() or dest in target:
            raise ValueError('名称重复或格式有误')
        if path[0] == '关系':
            pair = [v.strip() for v in dest.split('/')]
            if len(pair) != 2 or not all(pair) or pair[0] == pair[1] or '/'.join(pair) != dest:
                raise ValueError('请填两个不同的人名，用斜杠隔开')
        if path[0] in ('规则', '规则前提'):
            kind, _ = identity.entity(path[0], key)
            if kind and identity.entity(path[0], dest)[0] != kind:
                raise ValueError(f'请保留分类前缀「{kind}/」并填写名称')
        del target[key]
    target[dest] = value
    return [[' · '.join(path[:-1]), f'{key} · {old}', f'{dest} · {value}']]


def edit(root, data):
    with memory.database(root) as db:
        row, facts = current(db, data)
        n = data['n']
        if data['op'] == 'ledger_slots':
            return dict(slots=list(slots(facts, data['old'])))
        rows = list(db.execute('SELECT n,id,facts FROM current ORDER BY n'))
        if data.get('mode') == 'split':
            aliases = {name for r in rows for name in json.loads(r['facts']).get('别名', {})}
            changes = split(facts, data, aliases)
        else:
            changes = repair(facts, data)
        if not changes or facts == json.loads(row['facts']):
            raise ValueError('请先指定新的归属或修正值')
        memory.validate(facts)
        stamp = recall.digest([str(root.resolve()), n, facts, [(r['n'], r['id']) for r in rows]])
        if data['op'] == 'ledger_preview':
            volumes = memory.volumes(db)
            before = memory.replay(rows, volumes=volumes)
            previous = {(r['chapter'], r['message']) for r in before['findings']}
            report = memory.replay((dict(n=n, facts=json.dumps(facts)) if r['n'] == n else r for r in rows),
                                   volumes=volumes)
            warnings = [f"第{r['chapter']}章，{r['message']}" for r in report['findings']
                        if r['chapter'] == n or (r['chapter'], r['message']) not in previous]
            return dict(edits=changes, stamp=stamp, warnings=warnings)
        if data.get('stamp') != stamp:
            raise ValueError('作品或修正内容已变化，请重新预览')
        return organize.commit_changes(root, db, rows, {n: facts}, [n])
