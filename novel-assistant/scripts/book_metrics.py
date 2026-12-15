"""从正式版本计算净增和章节变化。仅读取已登记的人物、别名与伏笔。"""
from collections import defaultdict
from datetime import date, timedelta
import re

import editorial
import identity
import memory


def daily(root, today=None):
    today = today or date.today()
    previous, days = {}, defaultdict(int)
    with memory.database(root) as db:
        for n, body, stamp in db.execute("SELECT n,body,date(created,'localtime') FROM versions ORDER BY id"):
            size = len(re.findall('[一-龥]', body))
            if stamp:
                days[stamp] += size - previous.get(n, 0)
            previous[n] = size
    first = today - timedelta(days=6)
    recent = sum(v for k, v in days.items() if first.isoformat() <= k <= today.isoformat())
    return dict(today=today.isoformat(), days=days, total=sum(previous.values()), week=recent)


def quality(root):
    with memory.database(root) as db:
        report = memory.overview(db)
        bodies = db.execute('SELECT n,body FROM current ORDER BY n').fetchall()
    timeline = report['timeline']
    names = sorted(report['state']['人物'])
    aliases = report['state']['别名']
    options = defaultdict(set)
    for name in names:
        options[identity.base(name)].add(name)
        options[name].add(name)
    registered = set(names)
    for alias, name in aliases.items():
        if name in registered:
            options[alias].add(name)
    for entry in timeline:
        for alias in entry.get('别名', {}):
            if alias not in aliases and alias in options:
                options[alias].add(None)
    # 同一位置只认最长称呼，裸名对应多个档案时单列，不摊给每个人。
    labels = sorted(options, key=len, reverse=True)
    pattern = re.compile('|'.join(map(re.escape, labels))) if labels else None
    people = {name: [] for name in names}
    uncertain, pacing, clues = {}, [], {}
    for (n, body), entry in zip(bodies, timeline):
        style = editorial.style(body)
        pacing.append(dict(n=n, line=entry.get('故事线', '主线'), summary=entry.get('摘要', ''), **style))
        mentioned = set()
        prose = '\n'.join(s for s in body.splitlines() if not s.startswith('#'))
        for label in set(pattern.findall(prose)) if pattern else ():
            if len(options[label]) == 1:
                mentioned.update(options[label])
            else:
                uncertain.setdefault(label, []).append(n)
        for name in mentioned:
            people[name].append(n)
        for key in entry.get('伏笔', {}).keys() | entry.get('期限', {}).keys():
            clue = clues.setdefault(key, dict(name=key, first=n))
            if key in entry.get('伏笔', {}):
                clue['last'] = n
    state = report['state']
    for key, clue in clues.items():
        clue.update(status=state['伏笔'].get(key, '仅登记期限'), due=state['期限'].get(key))
    return dict(pacing=pacing, people=people, uncertain=uncertain, clues=sorted(clues.values(), key=lambda c: (c['first'], c['name'])))
