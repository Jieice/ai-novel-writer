"""用已保存版本做全书复核，工作台预览只替换本章内存中的事实。"""
from collections import Counter
from itertools import chain
from hashlib import sha256
import json
import re

import era_audit
import identity
import lexicon
import memory
import recall
import world
import story_arcs


def short_label(value):
    text = str(value)
    return text if len(text) <= 120 else text[:117] + '…'


def finding_identity(group, key, sources):
    payload = json.dumps([group, key, sorted(sources)], ensure_ascii=False, separators=(',', ':'))
    return sha256(payload.encode('utf8')).hexdigest()


def shared_storyline_findings(timeline):
    """提示当前全书共用的事实中，出现了互相独立的支线记录。"""
    latest, accounts = {}, {}
    for row in timeline:
        facts = row
        line = facts.get('故事线', '主线').strip() or '主线'
        chapter = row['chapter']
        for group in ('状态', '关系', '前提', '伏笔', '期限', '规则'):
            for key, value in facts.get(group, {}).items():
                if group in ('状态', '前提') and world.ability(key):
                    continue
                latest.setdefault((group, key), {})[line] = (chapter, value)
        for name, profile in facts.get('人物', {}).items():
            for field, value in profile.items():
                if field not in world.VISUAL and field not in ('出场', '生日', '年龄', '生死', '所在地', '最短路程小时'):
                    latest.setdefault(('人物资料/' + field, name), {})[line] = (chapter, value)
        for key, change in facts.get('收支', {}).items():
            balance, _, transactions = accounts.setdefault((key, line), [0, chapter, []])
            transactions.append((chapter, change))
            accounts[key, line] = [balance + change, chapter, transactions]

    findings = []
    for (group, key), entries in latest.items():
        if len(entries) < 2 or len({value for _, value in entries.values()}) < 2:
            continue
        detail = '；'.join(f'「{short_label(line)}」第{chapter}章为「{short_label(value)}」'
                             for line, (chapter, value) in entries.items())
        sources = [(line, chapter, value) for line, (chapter, value) in entries.items()]
        findings.append(dict(id=finding_identity(group, key, sources), review=None,
                             group=group, key=key, sources=sources,
                             chapter=max(chapter for chapter, _ in entries.values()), kind='故事线',
                             conflict=False, message=f'{group}「{short_label(key)}」跨线记录不同，{detail}。'
                             '这类事实目前全书共用，请核对是否应使用不同标记。'))
    resources = {}
    for (key, line), (balance, chapter, transactions) in accounts.items():
        resources.setdefault(key, []).append((line, balance, chapter, transactions))
    for key, entries in resources.items():
        if len(entries) < 2:
            continue
        detail = '、'.join(f'「{short_label(line)}」累计变动 {balance}（第{chapter}章有记录）'
                            for line, balance, chapter, _ in entries)
        sources = [(line, chapter, balance, transactions)
                   for line, balance, chapter, transactions in entries]
        findings.append(dict(id=finding_identity('收支', key, sources), review=None,
                             group='收支', key=key, sources=[(line, n, delta) for line, _, _, changes in entries
                                                          for n, delta in changes],
                             chapter=max(chapter for _, _, chapter, _ in entries), kind='故事线',
                             conflict=False, message=f'收支「{short_label(key)}」在多条故事线都有记录，{detail}。'
                             '余额目前全书合并累计，请核对是否应按故事线分别登记。'))
    return findings


def review_storyline_finding(root, finding_id, decision):
    if not isinstance(finding_id, str) or len(finding_id) != 64 or any(
            char not in '0123456789abcdef' for char in finding_id):
        raise ValueError('请重新载入跨线审查结果')
    if decision not in ('shared', 'split', 'pending'):
        raise ValueError('请选择确认共用、需要分线或待核对')
    with memory.database(root) as db:
        # 数据库连接已持有保留锁，校验与写入之间不会插入章节修改。
        current = shared_storyline_findings(memory.overview(db)['timeline'])
        if not any(item['id'] == finding_id for item in current):
            raise ValueError('跨线记录已变化，请重新审查后再标记')
        if decision == 'pending':
            db.execute('DELETE FROM storyline_reviews WHERE finding_id=?', (finding_id,))
        else:
            db.execute('''INSERT INTO storyline_reviews(finding_id,decision) VALUES(?,?)
                          ON CONFLICT(finding_id) DO UPDATE SET
                          decision=excluded.decision, updated=CURRENT_TIMESTAMP''',
                       (finding_id, decision))
    return dict(id=finding_id, review=None if decision == 'pending' else decision)


def preview(root, n, facts):
    memory.validate(facts)
    with memory.database(root) as db:
        before = db.execute('SELECT n,facts FROM current WHERE n<? ORDER BY n', (n,))
        return memory.replay(chain(before, [dict(n=n, facts=json.dumps(facts))]), writing=n,
                             volumes=memory.volumes(db))


def simulate_rules(root, n, facts):
    """只在内存中用假设事实替换第 n 章并重放全书，对比变更前后的冲突与规则状态，不写库。"""
    memory.validate(facts)
    line = facts.get('故事线', '主线').strip()
    with memory.database(root) as db:
        volumes = memory.volumes(db)
        saved = list(db.execute('SELECT n,facts FROM current ORDER BY n'))
    before = memory.replay(saved, storyline=line, volumes=volumes)
    trial = [row for row in saved if row['n'] != n]
    trial.append(dict(n=n, facts=recall.encoded(facts)))
    trial.sort(key=lambda row: row['n'])
    after = memory.replay(trial, storyline=line, volumes=volumes)

    def difference(left, right):
        def key(item):
            return item['chapter'], item['kind'], item['conflict'], item['message']
        remaining = Counter(map(key, right['findings']))
        for item in left['findings']:
            signature = key(item)
            if remaining[signature]:
                remaining[signature] -= 1
            else:
                yield item

    added = list(difference(after, before))
    resolved = list(difference(before, after))
    unchanged = len(before['findings']) - len(resolved)
    changes = []
    for group in ('规则', '状态', '余额'):
        left, right = before['state'][group], after['state'][group]
        for name in sorted(left.keys() | right.keys()):
            if left.get(name) != right.get(name):
                changes.append(dict(group=group, key=name, before=left.get(name), after=right.get(name)))
    affected = sorted({item['chapter'] for item in added} | {item['chapter'] for item in resolved})
    return dict(chapter=n, added=added, resolved=resolved, unchanged=unchanged, affected=affected,
                changes=changes, before_total=len(before['findings']), after_total=len(after['findings']))


def audit(root):
    book = str(root.resolve())
    with lexicon.storage() as db:
        db.execute('BEGIN')
        years = dict(db.execute('SELECT n,year FROM story_years WHERE book=?', (book,)))
        index = era_audit.build_index(db, book)
    with memory.database(root) as db:
        report = memory.overview(db)
        dates = {item['chapter']: item['date'] for item in report['dates']}
        findings = report['findings']
        findings.extend(shared_storyline_findings(report['timeline']))
        checked = 0
        for row in db.execute('SELECT n,body FROM current ORDER BY n'):
            n = row['n']
            when = dates.get(n)
            year = world.effective_year(years, n, when)
            if not year:
                continue
            checked += 1
            if when and int(when[:4]) != year:
                findings.append(dict(chapter=n, kind='时间', conflict=False,
                                     message=f'本章指定年份 {year} 和故事日期 {when} 不同，按指定年份检查'))
            result = era_audit.scan(row['body'], year, *index)
            for hit in result['hits']:
                message = (f'第{hit["line"]}行「{hit["title"]}」，故事为{year}年，'
                           f'{hit["year"]}年{hit["event"]}，{hit["source"]}')
                findings.append(dict(chapter=n, kind='年代', conflict=False, message=message,
                                     start=hit['start'], end=hit['end'], title=hit['title']))
            if result['truncated']:
                findings.append(dict(chapter=n, kind='年代', conflict=False, message='本章仅列出前 50 处'))
    last_mention = {key: r['chapter'] for r in report['timeline'] for key in r.get('伏笔', {})}
    for key, status in report['state']['伏笔'].items():
        if not identity.clue_closed(status) and key not in report['state']['期限']:
            source = last_mention[key]
            findings.append(dict(chapter=source, kind='伏笔', conflict=False, message=f'{key} 尚未回收，未设期限'))
    rows = report['timeline']
    findings = sorted(findings, key=lambda r: r['chapter'])
    cross_line = [item for item in findings if item['kind'] == '故事线' and 'id' in item]
    identities = {item['id'] for item in cross_line}
    with memory.database(root) as db:
        saved = dict(db.execute('SELECT finding_id,decision FROM storyline_reviews'))
        stale = set(saved) - identities
        db.executemany('DELETE FROM storyline_reviews WHERE finding_id=?',
                       ((finding_id,) for finding_id in stale))
    for item in cross_line:
        item['review'] = saved.get(item['id'])
    return dict(chapters=len(rows), dated=checked, recorded=sum(len(row) > 1 for row in rows),
                storylines=len({row.get('故事线', '主线').strip() or '主线' for row in rows}),
                findings=findings)


def repair_preview(root, n, data):
    """只返回单章事实草稿，不提交跨章改动。"""
    with memory.database(root) as db:
        rows = memory.overview(db)['timeline']
        item = next((r for r in shared_storyline_findings(rows) if r['id'] == data.get('reviewId')), None)
        if not item or not any(src == n for _, src, _ in item['sources']):
            raise ValueError('来源已变化，请重新审查')
        row = db.execute('SELECT id,facts FROM current WHERE n=?', (n,)).fetchone()
    facts = json.loads(row['facts'])
    group, key = item['group'], item['key']
    if group.startswith('人物资料/'):
        target, field = facts['人物'][key], group.split('/')[1]
    else:
        target, field = facts[group], key
    old = target[field]
    value = data.get('value')
    if not isinstance(value, str) or not value.strip():
        raise ValueError('请填写修正值')
    if type(old) is int:
        try:
            value = int(value)
        except ValueError:
            raise ValueError('期限或单笔收支须填写整数') from None
    target[field] = value
    memory.validate(facts)
    return dict(revision=row['id'], facts=facts, old=old, value=value)


def fact_keys(facts):
    keys = {}
    for group, entries in facts.items():
        if isinstance(entries, dict):
            for key, value in entries.items():
                keys[group, key] = value
        elif group == '长篇记忆':
            for entry in entries:
                keys[group, entry['范围'] + '/' + entry['名称']] = entry
        else:
            keys[group, ''] = entries
    return keys


def term_position(text, term):
    # 事实名称也会进入关键词列表，编号两端不能截断连续数字。
    pos = text.find(term)
    while pos >= 0:
        end = pos + len(term)
        if not ((pos and term[0].isdigit() and text[pos - 1].isdigit()) or
                (end < len(text) and term[-1].isdigit() and text[end].isdigit())):
            return pos
        pos = text.find(term, pos + 1)
    return -1


def impact(root, n, data):
    body, facts, query = data['body'], data['facts'], data.get('query', '')
    if not isinstance(body, str) or not isinstance(query, str) or type(data.get('revision')) is not int:
        raise ValueError('请检查正文和关键词')
    memory.validate(facts)
    with memory.database(root) as db:
        versions = db.execute('SELECT id,body,facts FROM versions WHERE n=? ORDER BY id DESC LIMIT 2', (n,)).fetchall()
        if not versions or versions[0]['id'] != data.get('revision'):
            raise ValueError('请先保存新章或重新载入当前版本')
        draft = body != versions[0]['body'] or facts != json.loads(versions[0]['facts'])
        if not draft and len(versions) < 2 and not query.strip():
            raise ValueError('本章只有一版，修改后可比较，或填写关键词查后文')
        old = versions[0] if draft else versions[-1]
        rows = [dict(r) for r in db.execute('SELECT n,id,facts FROM current ORDER BY n')]
        manual = story_arcs.manual_links(db)
        parts = memory.volumes(db)
        later = db.execute('SELECT n,body FROM current WHERE n>? ORDER BY n', (n,)).fetchall()

    def replay(encoded):
        result = memory.replay((dict(n=n, facts=encoded) if r['n'] == n else r for r in rows), volumes=parts)
        return {(r['chapter'], r['kind'], r['message'], r['conflict'])
                for r in result['findings'] if r['chapter'] > n}

    before, after = fact_keys(json.loads(old['facts'])), fact_keys(facts)
    changed = {k for k in before.keys() | after.keys() if before.get(k) != after.get(k)}
    reasons, conflicts = {}, set()
    if changed:
        for chapter, kind, message, conflict in sorted(replay(json.dumps(facts)) - replay(old['facts'])):
            if conflict:
                conflicts.add(chapter)
            reasons.setdefault(chapter, []).append(f'新增提示 · {kind} · {message}')
    parents = {}
    if changed or body != old['body']:
        timeline = [dict(chapter=r['n'], **json.loads(old['facts'] if r['n'] == n else r['facts'])) for r in rows]
        current_ids = {r['n']: r['id'] for r in rows}
        edges = story_arcs.dependencies(timeline, current_ids, manual)
        if changed:
            updated = [dict(chapter=n, **facts) if r['chapter'] == n else r for r in timeline]
            edges = chain(edges, story_arcs.dependencies(updated, current_ids, []))
        passages = set()
        if body != old['body']:
            def sentences(text):
                return Counter(re.split(r'[。！？!?\n]+', text))
            left, right = sentences(old['body']), sentences(body)
            passages = (left - right).keys() | (right - left).keys()
        parents = story_arcs.downstream(edges, n, changed, passages)
    terms = set(query.split())
    for group, key in changed:
        if key:
            terms.add(identity.base(key.rsplit('/', 1)[-1]))
        if group == '地点':
            terms.update(x for x in (before.get((group,key)), after.get((group,key))) if x)
    terms.discard('')
    ordered = sorted(terms, key=lambda t: (-len(t), t))
    # 只在改动部分与后文重复出现的字词上提示，不能据此判定冲突。
    pairs = recall.pairs(old['body']) ^ recall.pairs(body) if body != old['body'] else set()
    # 编号不按两字片段匹配，避免第9号和第90号互相命中。仍可手动搜索完整编号。
    pairs = {t for t in pairs if not any(c.isdigit() for c in t)}
    groups = {'前提': '状态', '知情前提': '认知', '规则前提': '规则', '期限': '伏笔'}
    changed_keys = {(groups.get(g,g), k) for g,k in changed if k}
    renamed = {key for group, key in before.keys() ^ after.keys() if group == '人物'}
    # 每章一票，避免同一段反复出现使普通词压过稀有线索。
    counts = Counter()
    candidates = {}
    if pairs:
        for saved in later:
            text = saved['body']
            present = {t for t in pairs if t in text} if len(pairs) ** 2 < len(text) else pairs & recall.pairs(text)
            candidates[saved['n']] = present
            counts.update(present)
    levels = ['冲突', '新增提示', '关联记录', '字词', '常见字词']
    hits = []
    for row, saved in zip((r for r in rows if r['n'] > n), later):
        chapter, text = row['n'], saved['body']
        notes = reasons.get(chapter, [])
        if chapter in parents:
            notes.append(story_arcs.path_note(parents, chapter))
        following = json.loads(row['facts'])
        for (group, key), value in fact_keys(following).items():
            if ((groups.get(group,group), key) in changed_keys or
                    (renamed and not renamed.isdisjoint(identity.references(group, key, value)))):
                notes.append(f'关联记录 · {group} · {key}')
        match = ''
        for term in ordered:
            pos = term_position(text, term)
            if pos >= 0:
                match = term
                break
        if chapter in conflicts:
            level = '冲突'
        elif chapter in reasons:
            level = '新增提示'
        else:
            level = '关联记录' if notes else '字词'
        if not match and candidates.get(chapter):
            match = min(candidates[chapter], key=lambda t: (counts[t], t))
            pos = text.index(match)
            if not notes and counts[match] > 1 and counts[match] * 2 > len(later):
                level = '常见字词'
        if match:
            notes.append(f'原文提及「{short_label(match)}」 · ' + text[max(0,pos-20):pos+40])
        if notes:
            hits.append(dict(chapter=chapter, line=following.get('故事线','主线'), reasons=notes, title=match, level=level, causal=chapter in parents))
    hits.sort(key=lambda hit: levels.index(hit['level']))
    common = sum(hit['level'] == '常见字词' for hit in hits)
    if common and data.get('showCommon') is not True:
        hits = hits[:-common]
    return dict(base=old['id'], draft=draft, scanned=len(later), common=common, hits=hits)
