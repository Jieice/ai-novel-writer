"""从正式章次和作者登记的依赖重建全书因果、人物变化与分卷提要。"""
from collections import defaultdict, deque
import json
import re
from uuid import uuid4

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


def convergence_rows(db, versions):
    if not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='notebook'").fetchone():
        return []
    rows = []
    for row in db.execute("SELECT id,rev,value FROM notebook WHERE scope='convergence' ORDER BY rowid DESC"):
        item = json.loads(row['value'])
        stale = any(versions.get(source['chapter']) != source['version'] for source in item['sources'])
        rows.append(dict(id=row['id'], rev=row['rev'], title=item['title'], target=item['target'],
                         target_line=item['target_line'], note=item['note'], sources=item['sources'], stale=stale))
    return rows


def set_convergence(root, data):
    operation = data.get('op')
    if operation not in ('convergence_save', 'convergence_delete'):
        raise ValueError('汇合规划操作无效')
    key = data.get('id')
    if key is not None and (not isinstance(key, str) or not key.strip()):
        raise ValueError('汇合规划编号无效')
    with memory.database(root) as db:
        book_notebook.ensure_table(db)
        row = db.execute("SELECT rev,value FROM notebook WHERE scope='convergence' AND id=?", (key,)).fetchone() if key else None
        if (key and not row) or (row and row['rev'] != data.get('rev')):
            raise ValueError('汇合规划已变化，请刷新后重新核对')
        before = json.loads(row['value']) if row else None
        if before != data.get('before'):
            raise ValueError('汇合规划已变化，请刷新后重新核对')
        if operation == 'convergence_delete':
            if not row:
                raise ValueError('汇合规划已删除，请刷新记忆中心')
            db.execute("DELETE FROM notebook WHERE scope='convergence' AND id=?", (key,))
            return dict(ok=True)
        title = book_notebook.text(data.get('title'), True).strip()
        note = book_notebook.text(data.get('note'), True).strip()
        target_line = book_notebook.text(data.get('target_line'), True).strip()
        target = data.get('target')
        sources = data.get('sources')
        if type(target) is not int or not 1 <= target < 2**63 or not isinstance(sources, list) or not 2 <= len(sources) <= 8:
            raise ValueError('汇合章须为正整数，并选择两到八个来源章节')
        normalized, seen_chapters, seen_lines = [], set(), set()
        for source in sources:
            chapter = source.get('chapter') if isinstance(source, dict) else None
            if type(chapter) is not int or not 0 < chapter < target or chapter in seen_chapters:
                raise ValueError('来源章节必须已保存、早于汇合章且不能重复')
            saved = db.execute('SELECT id,facts FROM current WHERE n=?', (chapter,)).fetchone()
            if not saved or saved['id'] != source.get('version'):
                raise ValueError('来源章节版本已变化，请刷新记忆中心并复核')
            line = json.loads(saved['facts']).get('故事线', '主线').strip()
            if line in seen_lines:
                raise ValueError('每个来源须来自不同故事线')
            seen_chapters.add(chapter)
            seen_lines.add(line)
            normalized.append(dict(chapter=chapter, line=line, version=saved['id']))
        item = dict(title=title, target=target, target_line=target_line, note=note,
                    sources=sorted(normalized, key=lambda source: source['chapter']))
        key = key or uuid4().hex
        rev = row['rev'] if row else 0
        db.execute("INSERT INTO notebook(scope,id,rev,value) VALUES('convergence',?,?,?) "
                   "ON CONFLICT(scope,id) DO UPDATE SET rev=excluded.rev,value=excluded.value",
                   (key, rev + 1, json.dumps(item, ensure_ascii=False)))
        return dict(id=key, rev=rev + 1)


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


def cause_graph(timeline, edges):
    """构建剧情因果有向无环图节点与层级，用于缩放、点击和上下游追踪。"""
    if not edges:
        return dict(nodes=[], edges=[])
    meta = {row['chapter']: row for row in timeline}
    in_deg, out_deg = defaultdict(int), defaultdict(int)
    children = defaultdict(list)
    chapters = set()
    indexed = []
    for index, edge in enumerate(edges):
        a, b = edge['start'], edge['end']
        chapters.add(a)
        chapters.add(b)
        out_deg[a] += 1
        in_deg[b] += 1
        children[a].append(b)
        indexed.append(dict(id=index, start=a, end=b, kind=edge['kind'], note=edge['note'],
                            stale=edge['kind'] == '待复核'))
    # 所有边均满足 start < end，按章号升序遍历即可在线性时间内算出最长路径深度。
    ordered = sorted(chapters)
    depth = {n: 0 for n in ordered}
    for n in ordered:
        base = depth[n] + 1
        for child in children[n]:
            if base > depth[child]:
                depth[child] = base
    nodes = []
    for n in ordered:
        row = meta.get(n, {})
        nodes.append(dict(n=n, line=row.get('故事线', '主线').strip() or '主线',
                          mode=row.get('叙事', '顺叙'), summary=row.get('摘要', '').strip()[:80],
                          in_degree=in_deg[n], out_degree=out_deg[n], depth=depth[n]))
    return dict(nodes=nodes, edges=indexed)


def trace_causes(edges, chapter):
    """从指定章节出发追踪全部上游起因与下游结果。"""
    parents, children = defaultdict(list), defaultdict(list)
    for index, edge in enumerate(edges):
        a, b = edge['start'], edge['end']
        children[a].append((b, index))
        parents[b].append((a, index))
    up_nodes, down_nodes, edge_ids = set(), set(), set()
    queue = deque([chapter])
    while queue:
        cur = queue.popleft()
        for prev, idx in parents[cur]:
            edge_ids.add(idx)
            if prev not in up_nodes:
                up_nodes.add(prev)
                queue.append(prev)
    queue = deque([chapter])
    while queue:
        cur = queue.popleft()
        for nxt, idx in children[cur]:
            edge_ids.add(idx)
            if nxt not in down_nodes:
                down_nodes.add(nxt)
                queue.append(nxt)
    return dict(chapter=chapter, upstream=sorted(up_nodes), downstream=sorted(down_nodes),
                edges=sorted(edge_ids))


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


def digest(timeline, rows, volumes, dates=()):
    calendar = {e['chapter']: e['date'] for e in dates}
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
        group['chapters'].append(dict(n=n, summary=summary, mode=mode, date=calendar.get(n),
                                      clock=facts.get('时刻'), place=facts.get('地点'), people=list(facts.get('人物', {}))))
        if mode == '回忆':
            continue
        for name, value in facts.get('伏笔', {}).items():
            if identity.clue_closed(value):
                open_clues[line].pop(name, None)
            else:
                open_clues[line][name] = n
        for name, value in facts.get('状态', {}).items():
            if name.endswith(('/目标', '/立场', '/动机')):
                group['changes'][name] = f'{value}（第{n}章）'
    for group in groups.values():
        group['clues'] = [f'{k}（第{v}章）' for k, v in group.pop('clue_state').items()]
    return list(groups.values())
