"""用已保存版本做全书复核，工作台预览只替换本章内存中的事实。"""
from itertools import chain
from hashlib import sha256
import json

import era_audit
import lexicon
import memory
import world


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
                if field not in ('出场', '生日', '年龄', '生死', '所在地', '最短路程小时'):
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
        if status != '已回收' and key not in report['state']['期限']:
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
