"""用已保存版本做全书复核，工作台预览只替换本章内存中的事实。"""
from itertools import chain
import json

import era_audit
import lexicon
import memory
import world


def short_label(value):
    text = str(value)
    return text if len(text) <= 120 else text[:117] + '…'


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
            balance, _ = accounts.setdefault((key, line), [0, chapter])
            accounts[key, line] = [balance + change, chapter]

    findings = []
    for (group, key), entries in latest.items():
        if len(entries) < 2 or len({value for _, value in entries.values()}) < 2:
            continue
        detail = '；'.join(f'「{short_label(line)}」第{chapter}章为「{short_label(value)}」'
                             for line, (chapter, value) in entries.items())
        findings.append(dict(chapter=max(chapter for chapter, _ in entries.values()), kind='故事线',
                             conflict=False, message=f'{group}「{short_label(key)}」跨线记录不同，{detail}。'
                             '这类事实目前全书共用，请核对是否应使用不同标记。'))
    resources = {}
    for (key, line), (balance, chapter) in accounts.items():
        resources.setdefault(key, []).append((line, balance, chapter))
    for key, entries in resources.items():
        if len(entries) < 2:
            continue
        detail = '、'.join(f'「{short_label(line)}」累计变动 {balance}（第{chapter}章有记录）'
                            for line, balance, chapter in entries)
        findings.append(dict(chapter=max(chapter for _, _, chapter in entries), kind='故事线',
                             conflict=False, message=f'收支「{short_label(key)}」在多条故事线都有记录，{detail}。'
                             '余额目前全书合并累计，请核对是否应按故事线分别登记。'))
    return findings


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
    return dict(chapters=len(rows), dated=checked, recorded=sum(len(row) > 1 for row in rows),
                storylines=len({row.get('故事线', '主线').strip() or '主线' for row in rows}),
                findings=sorted(findings, key=lambda r: r['chapter']))
