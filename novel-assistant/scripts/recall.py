"""从章前快照选择写作材料，不改动原始档案。"""
from hashlib import sha256
import json
import re

import identity

DEFAULT = 8000


def validate(entries):
    if not isinstance(entries, list):
        raise ValueError('长篇记忆需为列表')
    seen = set()
    for item in entries:
        if not isinstance(item, dict) or set(item) != {'范围', '名称', '内容', '操作'}:
            raise ValueError('请填写记忆的范围、名称、内容和操作')
        name, text, scope, mode = (item[k] for k in ('名称', '内容', '范围', '操作'))
        if (not isinstance(name, str) or not name.strip() or name != name.strip() or not isinstance(text, str)
                or scope not in ('全书', '本卷') or mode not in ('保留', '锁定', '废弃')
                or (mode != '废弃' and not text.strip())):
            raise ValueError('请核对记忆名称、范围、操作和内容')
        if (scope, name) in seen:
            raise ValueError(f'同一范围内重复登记了「{name}」')
        seen.add((scope, name))


def volume(parts, n):
    return next((v for v in reversed(parts) if v['first'] <= n), dict(first=0, title='未分卷'))


def history(rows, parts, warn):
    records, current = [], {}
    for row in rows:
        n = row['chapter']
        for entry in row.get('长篇记忆', []):
            name, text, scope, mode = (entry[k] for k in ('名称', '内容', '范围', '操作'))
            part = volume(parts, n)
            line = row.get('故事线', '主线').strip() if scope == '本卷' else ''
            first = part['first'] if line else None
            label = part['title'] + ' · ' + line if line else '全书'
            key = first, line, name
            old = current.get(key)
            if old:
                if old['text'] != text or old['mode'] != mode:
                    warn(n, '长篇记忆', f'「{name}」将更新第{old["chapter"]}章的{old["status"]}记录，请核对。', True)
                old['status'] = '旧版'
            elif mode == '废弃':
                warn(n, '长篇记忆', f'「{name}」在该范围没有可废弃的前文记录。')
            item = dict(name=name, text=text, scope=scope, mode=mode, chapter=n, first=first, line=line,
                        label=label, status={'保留': '有效', '锁定': '已锁定', '废弃': '已废弃'}[mode])
            records.append(item)
            if mode == '废弃':
                current.pop(key, None)
            else:
                current[key] = item
    return records


def active(report, parts, n, storyline):
    part = volume(parts, n)
    if part['first']:
        report['当前卷'] = part['title']
    for item in report.pop('notes'):
        if item['status'] not in ('有效', '已锁定'):
            continue
        if item['line'] and (item['line'] != storyline or item['first'] != part['first']):
            continue
        layer = item['scope'] + '记忆'
        report.setdefault(layer, {})[item['name']] = dict(内容=item['text'], 来源章=item['chapter'], 锁定=item['mode'] == '锁定')


def encoded(value):
    return json.dumps(value, ensure_ascii=False)


def digest(context):
    return sha256(encoded(context).encode()).hexdigest()


def usage(context, budget):
    raw = encoded(context)
    sizes = {key: len(encoded({key: value})) for key, value in context.items()}
    return dict(raw=raw, memoryHash=digest(context), characters=len(raw), bytes=len(raw.encode()), sizes=sizes, budget=budget)


def pairs(text):
    return {word[i:i+2] for word in re.findall(r'[一-龥a-zA-Z0-9]+', text) for i in range(len(word)-1)}


def pack(report, chapters, focus, budget):
    """以序列化后的字符计量，整条取舍。锁定项、同名提示和到期提醒允许超出目标。"""
    state = report['state']
    prompt, passage, place = focus
    text = '\n'.join((prompt, passage, place))
    terms = pairs(text)
    requested = pairs(prompt)
    aliases = {target for alias, target in state['别名'].items() if alias in text}
    if aliases:
        text += '\n' + '\n'.join(sorted(aliases))
        terms.update(pairs(text))
    result = {key: report[key] for key in ('storyline', 'date', '当前卷', '同名人物', '区分提示', '同名设定', '设定提示', 'reminders') if key in report}
    result.update(state={k: {} for k in state}, previous=report['previous'], timeline=[], hits=[])
    if report['issues'] and '未入库，请检查进度' in report['issues'][-1]:
        result['进度提示'] = report['issues'][-1]
    result['写作提示'] = '以当前设定为准，摘要仅作历史参考。记忆经过筛选，缺项不代表不存在。人物秘密按各自认知处理，未标知情时不要揭密。遵守规则和余额。'
    candidates = []
    for layer in ('全书记忆', '本卷记忆'):
        if layer not in report:
            continue
        target = result[layer] = {}
        for name, note in report[layer].items():
            if note['锁定']:
                target[name] = note
            else:
                candidates.append((8 if name in text else 5, note['来源章'], target, name, note))

    recent = chapters[-3:]
    origins = report['origins']
    mentioned = {name for row in recent for name in row.get('人物', {})}
    due = {item['key'] for item in report['reminders']}
    for group, items in state.items():
        for key, value in items.items():
            names = key.split('/')
            match = any(name and (name in text or identity.base(name) in text) for name in names)
            score = 8 if match else 6 if names[0] in mentioned else 4 if group == '规则' else 1
            if group in ('伏笔', '期限') and key in due:
                score = 9
            if group == '人物' and key in report['ages']:
                value = dict(value, 推算周岁=report['ages'][key])
            source = max(origins.get(key, {}).values(), default=0)
            candidates.append((score, source, result['state'][group], key, value))

    seen = set()
    for row in reversed(chapters):
        summary = row.get('摘要', '').strip()
        where = row.get('地点', '').strip()
        latest = row['chapter'] >= recent[0]['chapter']
        if summary in seen:
            summary = ''
        seen.add(summary)
        item = {k: row[k] for k in ('chapter', '日期', '时间', '时刻', '季节', '地点', '叙事', '相隔天数') if k in row}
        if summary:
            item['摘要'] = summary
        if latest:
            if len(item) > 1:
                candidates.append((7, row['chapter'], result['timeline'], None, item))
        elif summary:
            tokens = pairs(summary)
            overlap = len(terms & tokens)
            direct = bool(requested & tokens)
            local = bool(where and where in text)
            if overlap or local:
                score = (9 if direct else 8 if local else 6) + overlap / (1 + len(tokens))
                candidates.append((score, row['chapter'], result['hits'], None, item))

    remaining = budget - len(encoded(result))
    for _, _, target, key, value in sorted(candidates, key=lambda c: c[:2], reverse=True):
        if remaining <= 0 or (target is result['hits'] and len(target) >= 5):
            continue
        cost = len(encoded(value)) + (len(encoded(key)) + 2 if key is not None else 0) + (2 if target else 0)
        if cost <= remaining:
            remaining -= cost
            if key is None:
                target.append(value)
            else:
                target[key] = value
    result['timeline'].reverse()
    return result
