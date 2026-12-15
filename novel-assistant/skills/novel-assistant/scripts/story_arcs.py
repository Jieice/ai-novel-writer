"""从正式章次和作者登记的依赖重建全书因果、人物变化与分卷提要。"""
from collections import defaultdict, deque
import json
import re

import book_notebook
import identity
import memory
import recall


PREMISES = {'前提': '状态', '规则前提': '规则', '知情前提': '认知'}


def manual_links(db):
    if not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='notebook'").fetchone():
        return []
    return [json.loads(row[0]) for row in db.execute("SELECT value FROM notebook WHERE scope='cause' ORDER BY id")]


def set_link(root, data):
    a, b = data['start'], data['end']
    if type(a) is not int or type(b) is not int or not 0 < a < b < 2**63:
        raise ValueError('起因章必须早于结果章')
    key = f'{a}/{b}'
    with memory.database(root) as db:
        book_notebook.ensure_table(db)
        row = db.execute("SELECT value FROM notebook WHERE scope='cause' AND id=?", (key,)).fetchone()
        if (json.loads(row[0]) if row else None) != data.get('before'):
            raise ValueError('因果记录已变化，请刷新记忆中心')
        versions = [r[0] for r in db.execute('SELECT id FROM current WHERE n IN (?,?) ORDER BY n', (a, b))]
        if len(versions) != 2 or versions != data['versions']:
            raise ValueError('章节版本已变化，请刷新记忆中心')
        if data['op'] == 'cause_delete':
            db.execute("DELETE FROM notebook WHERE scope='cause' AND id=?", (key,))
        else:
            note = book_notebook.text(data['note'], True).strip()
            item = dict(start=a, end=b, note=note, versions=versions)
            db.execute("INSERT OR REPLACE INTO notebook(scope,id,rev,value) VALUES('cause',?,1,?)",
                       (key, recall.encoded(item)))
    return dict(ok=True)


def dependencies(timeline, versions, links):
    people, aliases = identity.cast(timeline)
    groups = identity.labels(people)
    blocked = {name for r in timeline for name in r.get('别名', {}) if name not in aliases}
    states = defaultdict(dict)
    for row in timeline:
        n = row['chapter']
        line = row.get('故事线', '主线').strip()
        if row.get('叙事') == '回忆':
            continue
        state = states[line]
        if row.get('叙事') == '穿越':
            state.clear()
        for requirement, group in PREMISES.items():
            for key, value in row.get(requirement, {}).items():
                if (identity.ambiguous(groups, requirement, key, value) or
                        blocked.intersection(identity.references(requirement, key, value))):
                    continue
                source = state.get((group, key))
                if source and source[1] == value:
                    yield dict(start=source[0], end=n, note=f'{requirement} · {key} 为 {value}',
                               field=(group, key), kind='前提匹配')
            for key, value in row.get(group, {}).items():
                state[group, key] = n, value
    for item in links:
        a, b = item['start'], item['end']
        if a in versions and b in versions:
            stale = item['versions'] != [versions[a], versions[b]]
            yield dict(start=a, end=b, note=item['note'], manual=item, kind='待复核' if stale else '作者登记')


def downstream(edges, chapter, changed, passages):
    children = defaultdict(list)
    for edge in edges:
        if edge['start'] == chapter and edge.get('field'):
            key = edge['field'][1].rsplit('/', 1)[-1]
            if not (edge['field'] in changed or ('故事线', '') in changed or ('叙事', '') in changed
                    or key and any(key in s for s in passages)):
                continue
        children[edge['start']].append(edge)
    # 首次到达即为最短路径，分支汇合时不重复展开。
    queue = deque([chapter])
    parents = {}
    while queue:
        a = queue.popleft()
        for edge in children[a]:
            b = edge['end']
            if b in parents:
                continue
            parents[b] = edge
            queue.append(b)
    return parents


def path_note(parents, n):
    edge = parents[n]
    path = [n]
    stale = False
    while n in parents:
        stale |= parents[n]['kind'] == '待复核'
        n = parents[n]['start']
        path.append(n)
    route = ' → '.join(f'第{k}章' for k in reversed(path))
    return '因果链 · ' + route + ' · ' + edge['note'] + ('（登记版本待复核）' if stale else '')


def growth(timeline, records):
    people, aliases = identity.cast(timeline)
    known = set(people)
    groups = identity.labels(people)
    trails, last = {}, defaultdict(dict)
    modes = {r['chapter']: r.get('叙事', '顺叙') for r in timeline}
    previous = None
    for index, r in enumerate(records):
        n, line, path = r['n'], r['line'].strip(), r['path']
        if n != previous and modes[n] == '穿越':
            last[line].clear()
        previous = n
        group = path[0]
        if group == '人物' and path[2] in ('身份', '性格', '经历', '生死', '年龄'):
            fields = [(path[1], path[2])]
        elif group == '状态' and '/' in path[1]:
            who, field = path[1].split('/', 1)
            fields = [(who, field)]
        elif group == '关系' and path[1].count('/') == 1:
            if identity.ambiguous(groups, group, path[1], r['value']):
                continue
            a, b = path[1].split('/')
            fields = [(a, '与' + b + '的关系'), (b, a + '与本人的关系')]
        else:
            continue
        for who, field in fields:
            name = aliases.get(who.strip(), who.strip())
            if name not in known:
                continue
            key = name, group, field
            old = last[line].get(key)
            mode = modes[n]
            if mode != '回忆':
                last[line][key] = r['value']
                if old == r['value']:
                    continue
            trail = trails.setdefault((name, line), dict(name=name, line=line, steps=[]))
            trail['steps'].append(dict(record=index, field=field, mode=mode, old=None if mode == '回忆' else old))
    return list(trails.values())


def digest(timeline, rows, volumes):
    groups, stages, open_clues = {}, {}, defaultdict(dict)
    for facts, row in zip(timeline, rows):
        n = facts['chapter']
        line = facts.get('故事线', '主线').strip()
        part = recall.volume(volumes, n)
        mode = facts.get('叙事', '顺叙')
        stage = facts.get('状态', {}).get('剧情阶段')
        if mode == '穿越':
            stages.pop(line, None)
            open_clues[line] = {}
        if mode != '回忆' and (line not in stages or stage and stage != stages[line][1]):
            stages[line] = n, stage or '未命名阶段'
        first, title = stages.get(line, (n, '回忆'))
        key = part['first'], line, first
        if key not in groups:
            # 每个阶段保留自己的快照，后来的回收不抹掉此前的悬念。
            open_clues[line] = open_clues[line].copy()
            groups[key] = dict(volume=part['title'], line=line, stage=title,
                               chapters=[], changes={}, clue_state=open_clues[line])
        group = groups[key]
        summary = facts.get('摘要', '').strip()
        if not summary:
            text = next((s.strip() for s in row['body'].splitlines() if s.strip() and not s.strip().startswith('#')), '')
            summary = '原文开头 · ' + re.split(r'(?<=[。！？!?])', text, 1)[0][:100] if text else '暂无摘要'
        group['chapters'].append(dict(n=n, summary=summary, mode=mode))
        if mode == '回忆':
            continue
        for name, value in facts.get('伏笔', {}).items():
            if value == '已回收':
                open_clues[line].pop(name, None)
            else:
                open_clues[line][name] = n
        for name, value in facts.get('状态', {}).items():
            if name.endswith(('/目标', '/立场', '/动机')):
                group['changes'][name] = f'{value}（第{n}章）'
    for group in groups.values():
        group['clues'] = [f'{k}（第{v}章）' for k, v in group.pop('clue_state').items()]
    return list(groups.values())
