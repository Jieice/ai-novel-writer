"""随章节快照重算人物与日期，保留旧版自由文本时间。"""
from datetime import date, timedelta
import re


FIELDS = ('生日', '年龄', '身份', '性格', '秘密', '经历', '生死', '出场')


def calendar(value):
    if isinstance(value, str) and re.fullmatch(r'[0-9]{4}(-[0-9]{2}-[0-9]{2})?', value):
        try:
            if len(value) == 4 and int(value):
                return value
            return date.fromisoformat(value).isoformat()
        except ValueError:
            pass
    raise ValueError('日期和生日请填有效公元年份或完整日期，例如 2008 或 2008-06-01')


def validate_people(people):
    if not isinstance(people, dict):
        raise ValueError('人物须按姓名填写')
    for name, fields in people.items():
        if not isinstance(name, str) or not name.strip() or not isinstance(fields, dict) or not fields:
            raise ValueError('请填写姓名和人物资料')
        for key, value in fields.items():
            if key == '年龄' and type(value) is int and value >= 0:
                continue
            if key not in FIELDS or key == '年龄' or not isinstance(value, str) or not value.strip():
                raise ValueError(f'请检查{name}的{key}，年龄须为非负整数，其他资料用文字')
            if key == '生日':
                calendar(value)
            if key == '生死' and value not in ('在世', '死亡', '复活', '不明'):
                raise ValueError('生死请填在世、死亡、复活或不明')


def age(born, now):
    if born and now and len(now) == len(born) == 10:
        return int(now[:4]) - int(born[:4]) - (now[5:] < born[5:])
    return None


class Clock:
    def __init__(self):
        self.main = self.current = None
        self.source = None
        self.events = []

    def step(self, n, facts, warn):
        mode = facts.get('叙事', '顺叙')
        when = facts.get('日期')
        if '相隔天数' in facts:
            if self.main and len(self.main) == 10:
                try:
                    when = (date.fromisoformat(self.main) + timedelta(days=facts['相隔天数'])).isoformat()
                except OverflowError:
                    warn(n, '时间', '日期超出公元 1 到 9999 年，无法推算')
            else:
                warn(n, '时间', '前文缺少完整主线日期，无法推算相隔天数')
        gap = None
        if when and self.main:
            if len(when) == len(self.main) == 10:
                gap = (date.fromisoformat(when) - date.fromisoformat(self.main)).days
            if mode == '顺叙' and (when[:4] < self.main[:4] or (gap is not None and gap < 0)):
                warn(n, '时间', f'{when} 早于第{self.source}章的 {self.main}，请核对叙事顺序')
        self.current = when
        if when or facts.get('时间') or facts.get('地点') or mode != '顺叙':
            self.events.append(dict(chapter=n, date=when, mode=mode, days=gap, previous=self.source,
                                    time=facts.get('时间'), place=facts.get('地点'), summary=facts.get('摘要')))
        # 回忆只改变本章显示的日期，下一章仍从主线推算。
        if mode != '回忆' and (when or mode == '穿越' or '相隔天数' in facts):
            self.main, self.source = when, n


def update_people(n, facts, people, sources, now, warn):
    for name, change in facts.get('人物', {}).items():
        profile = people.setdefault(name, {})
        origin = sources.setdefault(name, {})
        if profile.get('生死') == '死亡' and change.get('生死') != '复活' and (
                '出场' in change or change.get('生死') == '在世') and facts.get('叙事', '顺叙') == '顺叙':
            warn(n, '人物', f'{name}在第{origin["生死"]}章已死亡，请核对出场或复活原因')
        before, after = profile.get('生日'), change.get('生日')
        if before and after and not (before.startswith(after) or after.startswith(before)):
            warn(n, '生日', f'{name}的生日为{after}，第{origin["生日"]}章记录为{before}', True)
        for key, value in change.items():
            if key != '出场':
                profile[key] = value
                origin[key] = n
        born = profile.get('生日')
        actual = age(born, now)
        if born and now and (born[:4] > now[:4] or (actual is not None and actual < 0)):
            if '出场' in change or '年龄' in change:
                warn(n, '年龄', f'{name}尚未出生，生日为{born}，本章日期为{now}')
        elif actual is not None and '年龄' in change and actual != change['年龄']:
            warn(n, '年龄', f'{name}登记为{change["年龄"]}岁，按第{origin["生日"]}章生日计算为{actual}岁', True)


def chapter_date(root, n):
    """独立检查也能读到已保存的日期，不在未建库的作品中创建记忆库。"""
    from contextlib import closing
    import json
    import sqlite3
    path = root / '.novel/story.db'
    if not path.is_file():
        return None
    clock = Clock()
    with closing(sqlite3.connect(path.as_uri() + '?mode=ro', uri=True)) as db:
        if db.execute('PRAGMA user_version').fetchone()[0] != 1:
            return None
        for number, raw in db.execute('SELECT n,facts FROM current WHERE n<=? ORDER BY n', (n,)):
            clock.step(number, json.loads(raw), lambda *args: None)
            if number == n:
                return clock.current
    return None


def effective_year(years, n, when):
    return years.get(n) or (int(when[:4]) if when else years.get(0))
