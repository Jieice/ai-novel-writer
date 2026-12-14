"""用已保存版本做全书复核，工作台预览只替换本章内存中的事实。"""
from itertools import chain
import json

import era_audit
import lexicon
import memory
import world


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
                findings=sorted(findings, key=lambda r: r['chapter']))
