"""沿用旧作品的文字键。姓名后的全角括号仅用于区分档案。"""
import re


def unique(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f'重复字段「{key}」，同名人物请分别加标记，如李明（医生）、李明（船长）')
        result[key] = value
    return result


def base(name):
    return re.sub(r'（[^（）]+）$', '', name).strip() or name


def labels(people):
    groups = {}
    for name in sorted(people):
        plain = base(name)
        if name != plain:
            groups.setdefault(plain, []).append(name)
    return groups


def references(group, key, value):
    if group == '人物':
        return [key]
    if group == '关系':
        return [part.strip() for part in key.split('/')]
    if group == '别名':
        return [value]
    if group in ('认知', '知情前提', '收支', '状态', '前提'):
        return [key.split('/')[0].strip()]
    return []


def ambiguous(groups, group, key, value):
    for name in references(group, key, value):
        options = groups.get(base(name))
        if options and (name == base(name) or name not in options):
            return f'「{name}」请核对同名人物，使用完整标记，如 {"、".join(options)}'
    return ''


def alias_update(aliases, blocked, people, changes):
    for key, name in changes.items():
        if key in aliases and aliases[key] != name:
            blocked.add(key)
        aliases[key] = name
    for key in list(aliases):
        if key in blocked or (key in people and key != aliases[key]):
            blocked.add(key)
            del aliases[key]


def review(n, facts, state, origins, sources, blocked, groups, warn):
    people = state['人物']
    for name, change in facts.get('人物', {}).items():
        old = people.get(name, {}).get('身份')
        if old and change.get('身份', old) != old:
            source = origins[name]['身份']
            warn(n, '人物', f'{name}的身份从第{source}章的「{old}」变为「{change["身份"]}」，'
                 '请核对是否同名。若为同一人身份变化，可保留。')
    for name in facts.get('人物', {}):
        plain = base(name)
        if plain != name:
            options = groups.setdefault(plain, [])
            if name not in options:
                options.append(name)
                if plain in people:
                    warn(n, '同名', f'「{plain}」已有未标记的档案，请核对前文是否需要补标记。')
    if groups:
        messages = set()
        for group, items in facts.items():
            if isinstance(items, dict):
                for key, value in items.items():
                    issue = ambiguous(groups, group, key, value)
                    if issue and issue not in messages:
                        warn(n, '同名', issue, True)
                        messages.add(issue)
    changes = facts.get('别名', {})
    previous = blocked.copy()
    if changes or facts.get('人物'):
        alias_update(state['别名'], blocked, people.keys() | facts.get('人物', {}).keys(), changes)
    for key in sorted(blocked - previous):
        warn(n, '别名', f'「{key}」指向多人或与人物重名，已停止自动扩展检索，请核对称呼。', True)
    for pair in facts.get('关系', {}):
        parts = pair.split('/')
        if len(parts) != 2 or not all(p.strip() for p in parts) or parts[0].strip() == parts[1].strip():
            warn(n, '关系', f'「{pair}」请用两个不同的人物标记，格式为甲/乙。')
        elif '/'.join(reversed(parts)) in state['关系'] or '/'.join(reversed(parts)) in facts['关系']:
            warn(n, '关系', f'「{pair}」与已有记录顺序相反，若为同一条关系请沿用原顺序。')
    for key, status in facts.get('伏笔', {}).items():
        if status != '已回收' and state['伏笔'].get(key) == '已回收':
            warn(n, '伏笔', f'「{key}」此前已回收，请核对是否为新线索，旧期限已清除。')
            state['期限'].pop(key, None)
            sources.pop(('期限', key), None)
