"""本书的时代资料和本地复核。年度入选不等同于首次出现。"""
import json
from pathlib import Path
import sys

import era_sources
import lexicon
from years import EVIDENCE

WEB = (Path(sys._MEIPASS) if getattr(sys, 'frozen', False) else Path(__file__).resolve().parents[1]) / 'web'
BASE = json.loads((WEB / 'era-base.json').read_text(encoding='utf8'))
PERSONAL = '本书采集'
ASCII_LOWER = str.maketrans('ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz')


def field(row, key, limit):
    s = row.get(key)
    if not isinstance(s, str) or not s.strip() or not s.isprintable() or len(s) > limit:
        raise ValueError(f'请检查 {key}，必填且最多 {limit} 字')
    return s.strip()


def validate(pack):
    if not isinstance(pack, dict) or type(pack.get('version')) is not int or not 1 <= pack['version'] <= 2**31-1:
        raise ValueError('资料包 version 须为正整数')
    name = field(pack, 'name', 48)
    rows = pack.get('items')
    if not isinstance(rows, list) or not 1 <= len(rows) <= 1000:
        raise ValueError('每包限 1 到 1000 条，请检查 items 或拆包')
    items = []
    seen = set()
    for i, row in enumerate(rows, 1):
        if not isinstance(row, dict):
            raise ValueError(f'第 {i} 条应为对象')
        title = field(row, 'title', 60)
        year = lexicon.year_value(row.get('year'))
        if not year or title.lower() in seen:
            raise ValueError(f'第 {i} 条缺少年份或词名重复')
        seen.add(title.lower())
        item = dict(title=title, year=year, event=field(row, 'event', 24), source=field(row, 'source', 320))
        if 'note' in row:
            item['note'] = field(row, 'note', 320)
        items.append(item)
    return dict(name=name, version=pack['version'], items=items)


def packages(db, book):
    data = {BASE['name']: dict(BASE, enabled=True, builtin=True)}
    for name, enabled, payload in db.execute('SELECT name,enabled,payload FROM era_packages WHERE book=?', (book,)):
        if name == BASE['name']:
            data[name]['enabled'] = bool(enabled)
        else:
            data[name] = dict(json.loads(payload), enabled=bool(enabled), builtin=False)
    return data


def manage(root, data):
    book, op = str(root.resolve()), data['op']
    if op == 'era_lookup':
        if data.get('online') is not True:
            raise ValueError('请先允许本次联网')
        return dict(rows=era_sources.lookup(data['keyword']))
    with lexicon.storage() as db:
        if op not in ('era_list', 'era_export'):
            db.execute('BEGIN IMMEDIATE')
        packs = packages(db, book)
        if op == 'era_export':
            p = packs[data['name']]
            return {k: p[k] for k in ('name', 'version', 'items')}
        if op == 'era_remove':
            name = data['name']
            if name == BASE['name'] or name not in packs or packs[name]['version'] != data.get('version'):
                raise ValueError('资料包已变化或为内置包，请重新查看')
            db.execute('DELETE FROM era_packages WHERE book=? AND name=?', (book, name))
        elif op != 'era_list':
            if op == 'era_import':
                pack = validate(data['pack'])
                name = pack['name']
                if name == BASE['name']:
                    raise ValueError('内置包名称已占用，修改包名后再导入')
                old = packs.get(name)
                if old and (old['version'] != data.get('version') or old['version'] >= pack['version']):
                    raise ValueError('已有同名包，更新时请提高版本号并重新确认')
                enabled = old['enabled'] if old else True
            elif op in ('era_collect', 'era_batch'):
                name = PERSONAL
                old = packs.get(name, dict(version=0, items=[]))
                entries = [data['item']] if op == 'era_collect' else data['items']
                if old['version'] != data.get('version'):
                    raise ValueError('采集记录已变化，请重新打开资料库')
                batch = validate(dict(name=name, version=1, items=entries))['items']
                titles = {r['title'].lower() for r in batch}
                rows = [r for r in old['items'] if r['title'].lower() not in titles]
                pack = validate(dict(name=name, version=old['version']+1, items=rows+batch))
                enabled = old.get('enabled', True)
            elif op == 'era_toggle':
                name, enabled = data['name'], data['enabled']
                if type(enabled) is not bool or name not in packs:
                    raise ValueError('请刷新资料包列表')
                pack = validate(packs[name])
            else:
                raise ValueError('未知的资料操作')
            db.execute('INSERT OR REPLACE INTO era_packages VALUES(?,?,?,?)',
                       (book, name, enabled, None if name == BASE['name'] else json.dumps(pack, ensure_ascii=False)))
        info = lexicon.story(db, book, data['n'])
        current = packages(db, book)
        return dict(**info, packs=[dict(name=k, enabled=p['enabled'], version=p['version'],
                    builtin=p['builtin'], count=len(p['items'])) for k, p in current.items()])


def build_index(db, book):
    facts = {}
    for pack in packages(db, book).values():
        if not pack['enabled']:
            continue
        for row in pack['items']:
            if 'note' in row:
                continue  # 物价等资料没有首发含义，只供作者查阅。
            key = row['title'].translate(ASCII_LOWER)
            # 同名资料取较早记录，避免将后续平台发行误作首次发行。
            prev = facts.get(key)
            if not prev or pack['name'] == PERSONAL or (prev['pack'] != PERSONAL and row['year'] < prev['year']):
                facts[key] = dict(row, pack=pack['name'], kind='记录')
    # 日常词和单字歧义大，只检查辨识度较高的流行表达。
    for word in EVIDENCE:
        if len(word) < 3 and word not in ('破防', '内卷', '躺平', '给力', '官宣'):
            continue
        if word.lower() in facts:
            continue
        info = lexicon.period_info(db, word, None)
        first = lexicon.parse_periods(info['periods'])[0][0]
        facts[word.lower()] = dict(title=word, year=first, event='流行记录', pack='流行语',
                                   source=info['evidence'], kind='用语')
    # 长词优先，例如微信红包和微信。英文词只匹配独立名称。
    index = {}
    for key in sorted(facts, key=len, reverse=True):
        index.setdefault(key[0], []).append(key)
    return index, facts


def audit(root, body, n, year=None):
    book = str(root.resolve())
    with lexicon.storage() as db:
        year = lexicon.year_value(year) or lexicon.story(db, book, n)['year']
        if not year:
            return dict(year=None, hits=[], truncated=False)
        index, facts = build_index(db, book)
    return scan(body, year, index, facts)


def scan(body, year, index, facts):
    hits = []
    line, pos = 1, 0
    lower = body.translate(ASCII_LOWER)

    def latin(c):
        return c.isascii() and c.isalnum()

    while pos < len(body):
        if body[pos] == '\n':
            line += 1
        for key in index.get(lower[pos], ()):
            if not lower.startswith(key, pos):
                continue
            end = pos + len(key)
            if (pos and latin(key[0]) and latin(lower[pos-1])) or (
                    end < len(body) and latin(key[-1]) and latin(lower[end])):
                continue
            row = facts[key]
            if row['year'] > year:
                if len(hits) == 50:
                    return dict(year=year, hits=hits, truncated=True)
                hits.append(dict(row, line=line, start=pos, end=end,
                                 excerpt=body[max(0, pos-24):end+24].strip()))
            pos = end
            break
        else:
            pos += 1
    return dict(year=year, hits=hits, truncated=False)
