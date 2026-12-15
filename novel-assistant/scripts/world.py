"""随章节快照重算人物与日期，保留旧版自由文本时间。"""
from datetime import date, timedelta
import re


VISUAL = ('外貌', '服装', '标志性道具')
FIELDS = VISUAL + ('生日', '年龄', '身份', '性格', '秘密', '经历', '生死', '出场', '所在地', '最短路程小时')


def valid_time(value):
    return isinstance(value, str) and re.fullmatch(r'(?:[01][0-9]|2[0-3]):[0-5][0-9]', value)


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
            if key == '最短路程小时':
                if type(value) is not int or value < 0 or not fields.get('所在地'):
                    raise ValueError('最短路程小时须为非负整数，并填写人物所在地')
                continue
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


class StoryLine:
    def __init__(self):
        self.date = self.source = self.time = None
        self.seasons = {}
        self.positions = {}
        self.ages = {}
        self.knowledge = {}
        self.abilities = {}
        self.profiles = {}
        self.origins = {}

    def check_season(self, n, facts, when, warn):
        season = facts.get('季节')
        if not season or not when or len(when) != 10:
            return
        place = facts.get('地点', '').strip()
        month = int(when[:4]) * 12 + int(when[5:7])
        if place in self.seasons:
            source, old, start = self.seasons[place]
            if {season, old} in ({'冬', '夏'}, {'春', '秋'}) and 0 <= month - start <= 1:
                warn(n, '季节', f'第{source}章为{old}季，本章为{season}季，请核对季节、地点或特殊气候')
        self.seasons[place] = (n, season, month)

    def check_people(self, n, facts, when, warn):
        for name, fields in facts.get('人物', {}).items():
            life = fields.get('生死')
            old = self.profiles.get(name, {}).get('生死')
            source = self.origins.get(name, {}).get('生死')
            if old == '死亡' and life != '复活' and ('出场' in fields or '所在地' in fields or life == '在世'):
                warn(n, '人物', f'{name}在第{source}章已死亡，请核对出场或复活原因')
            if life == '复活' and old in ('复活', '在世'):
                warn(n, '人物', f'{name}在第{source}章为{old}，本章再次复活，请核对死亡记录')
            birthday = fields.get('生日') or self.profiles.get(name, {}).get('生日')
            if '年龄' in fields and when and age(birthday, when) is None:
                years = fields['年龄']
                if name in self.ages:
                    src, earlier, was = self.ages[name]
                    delta = int(when[:4]) - int(earlier[:4])
                    lo, hi = delta - 1, delta + 1
                    if len(when) == len(earlier) == 10:
                        lo = delta - (when[5:] < earlier[5:])
                        hi = delta + (when[5:] > earlier[5:])
                    if delta >= 0 and not max(0, lo) <= years - was <= hi:
                        warn(n, '年龄', f'{name}在第{src}章（{earlier}）为{was}岁，本章（{when}）为{years}岁，请核对年龄跨度', True)
                self.ages[name] = n, when, years
            if '所在地' in fields:
                place, time = fields['所在地'], facts.get('时刻')
                hours = fields.get('最短路程小时')
                if name in self.positions:
                    src, origin, earlier, start = self.positions[name]
                    if origin != place and hours:
                        if when and earlier and len(when) == len(earlier) == 10:
                            days = (date.fromisoformat(when) - date.fromisoformat(earlier)).days
                            # 缺少时刻时按最大可用时间核对，避免把同一天当作零小时。
                            minutes = days * 1440 + minute(time, 1439) - minute(start, 0)
                            if minutes < hours * 60:
                                warn(n, '行程', f'{name}从第{src}章的{origin}到{place}，间隔不足设定的{hours}小时', True)
                        else:
                            warn(n, '行程', f'{name}从第{src}章的{origin}到{place}，缺少完整日期，请核对行程')
                elif hours and facts.get('叙事') != '穿越':
                    warn(n, '行程', f'{name}缺少上次所在地，请补充行程起点')
                self.positions[name] = n, place, when, time

    def check_abilities(self, n, facts, warn):
        for key, required in facts.get('前提', {}).items():
            if not ability(key):
                continue
            old, src = self.abilities.get(key, (None, None))
            if old != required:
                evidence = f'第{src}章为{old}' if src else '此前未登记'
                warn(n, '因果', f'{key}要求章前为{required}，{evidence}，请核对获得和使用的顺序', bool(src))
        for key, value in facts.get('状态', {}).items():
            if ability(key):
                self.abilities[key] = value, n


def ability(key):
    return '/能力/' in key


def minute(time, default):
    return int(time[:2]) * 60 + int(time[3:]) if time else default


class Clock:
    def __init__(self):
        self.label = '主线'
        self.current = None
        self.lines = {'主线': StoryLine()}
        self.events = []

    @property
    def main(self):
        return self.lines['主线'].date

    def step(self, n, facts, warn, *, review=False):
        mode = facts.get('叙事', '顺叙')
        label = facts.get('故事线', '主线').strip()
        if label not in self.lines:
            self.lines[label] = StoryLine()
        line = self.lines[label]
        self.label = label
        when, time = facts.get('日期'), facts.get('时刻')
        previous = line.date
        if '相隔天数' in facts:
            if previous and len(previous) == 10:
                try:
                    when = (date.fromisoformat(previous) + timedelta(days=facts['相隔天数'])).isoformat()
                except OverflowError:
                    warn(n, '时间', '日期超出公元 1 到 9999 年，无法推算')
            else:
                warn(n, '时间', f'「{label}」缺少完整日期，无法推算相隔天数')
        gap = None
        if when and previous:
            if len(when) == len(previous) == 10:
                gap = (date.fromisoformat(when) - date.fromisoformat(previous)).days
            earlier = gap == 0 and time and line.time and time < line.time
            if mode == '顺叙' and (when[:4] < previous[:4] or (gap is not None and gap < 0) or earlier):
                warn(n, '时间', f'{when} {time or ""} 早于「{label}」第{line.source}章的 {previous} {line.time or ""}，请核对顺序')
        if time and (not when or len(when) != 10):
            warn(n, '时间', '时刻缺少完整日期，无法精确核对先后')
        self.current = when
        if facts and review:
            self.events.append(dict(chapter=n, date=when, mode=mode, days=gap, previous=line.source,
                                    line=label, clock=time, season=facts.get('季节'), time=facts.get('时间'),
                                    place=facts.get('地点'), summary=facts.get('摘要')))
        if mode == '回忆':
            return line
        if mode == '穿越':
            line = self.lines[label] = StoryLine()

        if review:
            line.check_season(n, facts, when, warn)
            line.check_people(n, facts, when, warn)
            line.check_abilities(n, facts, warn)
        if when or mode == '穿越' or '相隔天数' in facts:
            line.date, line.source, line.time = when, n, time
        return line


def update_people(n, facts, people, sources, now, warn, line):
    for name, change in facts.get('人物', {}).items():
        profile = people.setdefault(name, {})
        origin = sources.setdefault(name, {})
        before, after = line.profiles.get(name, {}).get('生日'), change.get('生日')
        if before and after and not (before.startswith(after) or after.startswith(before)):
            warn(n, '生日', f'{name}的生日为{after}，第{line.origins[name]["生日"]}章记录为{before}', True)
        for key, value in change.items():
            if key in ('出场', '最短路程小时'):
                continue
            if key in VISUAL or key in ('年龄', '生死', '所在地', '生日'):
                if facts.get('叙事') != '回忆':
                    line.profiles.setdefault(name, {})[key] = value
                    line.origins.setdefault(name, {})[key] = n
                continue
            profile[key] = value
            origin[key] = n
        born = after or before
        actual = age(born, now)
        if born and now and (born[:4] > now[:4] or (actual is not None and actual < 0)):
            if '出场' in change or '年龄' in change:
                warn(n, '年龄', f'{name}尚未出生，生日为{born}，本章日期为{now}')
        elif actual is not None and '年龄' in change and actual != change['年龄']:
            warn(n, '年龄', f'{name}登记为{change["年龄"]}岁，按第{n if after else line.origins[name]["生日"]}章生日计算为{actual}岁', True)


def chapter_date(root, n, calendar=None):
    """独立检查也能读到已保存的日期，不在未建库的作品中创建记忆库。"""
    from contextlib import closing
    import json
    import sqlite3
    if calendar is not None:
        from memory import validate
        validate(calendar)
        if not calendar.keys() <= {'日期', '相隔天数', '故事线', '叙事'}:
            raise ValueError('请核对本章日期')
        if '相隔天数' not in calendar:
            return calendar.get('日期')
    path = root / '.novel/story.db'
    if not path.is_file():
        return None
    clock = Clock()
    with closing(sqlite3.connect(path.as_uri() + '?mode=ro', uri=True)) as db:
        if db.execute('PRAGMA user_version').fetchone()[0] != 1:
            return None
        for number, raw in db.execute('SELECT n,facts FROM current WHERE n<=? ORDER BY n', (n if calendar is None else n-1,)):
            clock.step(number, json.loads(raw), lambda *args: None)
            if number == n:
                return clock.current
    if calendar is not None:
        clock.step(n, calendar, lambda *args: None)
        return clock.current
    return None


def effective_year(years, n, when):
    return years.get(n) or (int(when[:4]) if when else years.get(0))
