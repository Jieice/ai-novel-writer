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
    if group == '别名' or (group in ('规则', '规则前提') and key.startswith('物品/')):
        return [value]
    if group == '收支' and '/' not in key:
        return []
    if group in ('认知', '知情前提', '收支', '状态', '前提'):
        return [key.split('/')[0].strip()]
    return []


def ambiguous(groups, group, key, value):
    for name in references(group, key, value):
        options = groups.get(base(name))
        if options and (name == base(name) or name not in options):
            return f'「{name}」请核对同名人物，使用完整标记，如 {"、".join(options)}'
    return ''


TRACKED = ('物品', '势力', '地点')
PROFILE_ENTITIES = {'所在地': '地点', '标志性道具': '物品'}
CLUE_STAGES = ('埋入', '暗示', '强化', '揭晓', '已回收', '已废弃')
CLUE_CLOSED = frozenset(('已回收', '已废弃'))
CLUE_STAGE_ORDER = {stage: index for index, stage in enumerate(CLUE_STAGES)}


def clue_stage(value):
    if not isinstance(value, str):
        return ''
    text = value.strip()
    if text in CLUE_STAGE_ORDER:
        return text
    if text == '回收':
        return '已回收'
    if text == '废弃':
        return '已废弃'
    for stage in CLUE_STAGES:
        if text.startswith(stage) and (len(text) == len(stage) or text[len(stage)] in ('：', ':', '·', ' ', '（', '(')):
            return stage
    return text


def clue_closed(value):
    return clue_stage(value) in CLUE_CLOSED


def entity(group, key):
    if group in ('规则', '规则前提'):
        kind, _, name = key.partition('/')
        if kind in TRACKED and name.strip():
            return kind, name.strip()
    if group in ('收支', '余额'):
        return '物品', key.rsplit('/', 1)[-1].strip()
    if group in ('伏笔', '期限'):
        return '伏笔', key.strip()
    if group == '地点':
        return '地点', key.strip()
    return None, ''


def entities(facts):
    for profile in facts.get('人物', {}).values():
        for field, kind in PROFILE_ENTITIES.items():
            if profile.get(field):
                yield kind, profile[field].strip()
    for group in ('规则', '规则前提', '伏笔', '期限', '收支', '余额'):
        for key in facts.get(group, {}):
            kind, name = entity(group, key)
            if kind:
                yield kind, name
    if facts.get('地点'):
        yield '地点', facts['地点'].strip()


def entity_labels(*records):
    names = {}
    for facts in records:
        for kind, name in entities(facts):
            names.setdefault(kind, set()).add(name)
    return {kind: groups for kind, values in names.items() if (groups := labels(values))}


def candidate_labels(state, draft, proposed):
    tracked = entity_labels(state, draft)
    for kind, options in entity_labels(proposed).items():
        for plain, tags in options.items():
            tracked.setdefault(kind, {}).setdefault(plain, tags)
    return tracked


def check_entity(groups, kind, name):
    options = groups.get(kind, {}).get(base(name))
    if options and name not in options:
        return f'「{name}」请核对同名{kind}，使用完整标记，如 {"、".join(options)}'
    return ''


def review_entities(n, facts, index, warn):
    # 同章先收齐全部标记，避免期限和伏笔的填写顺序影响结果。
    touched = set()
    for kind, name in entities(facts):
        plain = base(name)
        names = index.setdefault((kind, plain), set())
        if name not in names or name == plain:
            touched.add((kind, plain))
        names.add(name)
    for kind, plain in sorted(touched):
        names = index[kind, plain]
        if plain in names and len(names) > 1:
            options = '、'.join(sorted(names - {plain}))
            warn(n, '同名', f'「{plain}」存在未标记的同名{kind}，请核对原章并使用完整标记，如 {options}。', True)


def cast(timeline, warn=None):
    """保留原始指向到章末，再解析整条链，避免把重复登记误判为改名。"""
    people, edges, sources, blocked = {}, {}, {}, set()
    for row in timeline:
        n = row['chapter']
        for name in row.get('人物', {}):
            people.setdefault(name, n)
        for key, name in row.get('别名', {}).items():
            if key in edges and edges[key] != name and key not in blocked:
                blocked.add(key)
                if warn:
                    warn(n, '别名', f'「{key}」指向多人，已停止自动扩展检索，请核对称呼。', True)
            edges[key] = name
            sources.setdefault(key, n)
    groups = labels(people)
    for key in edges:
        if key not in blocked and (key in people or key in groups):
            blocked.add(key)
            if warn:
                first = people[key] if key in people else min(people[k] for k in groups[key])
                warn(max(first, sources[key]), '别名', f'「{key}」与人物重名，请核对称呼。', True)
    # 通往循环、重名或共用称呼的前缀也要停用。
    resolved = {}
    for key in edges:
        path = {}
        name = key
        while name in edges and name not in resolved and name not in blocked:
            if name in path:
                loop = list(path)[path[name]:]
                if warn:
                    warn(max(sources[k] for k in loop), '别名', '别名循环，请核对「' + '、'.join(loop) + '」。', True)
                blocked.update(loop)
                break
            path[name] = len(path)
            name = edges[name]
        if name in blocked or ambiguous(groups, '别名', key, name):
            blocked.update(path)
        else:
            resolved.update(dict.fromkeys(path, resolved.get(name, name)))
    return sorted(people.keys() - blocked - groups.keys()), resolved


def perspectives(timeline, warn=None, *, storyline='主线'):
    names, aliases = cast(timeline, warn)
    registered = set(names)
    lines = {}
    for row in timeline:
        if row.get('叙事') == '回忆':
            continue
        label = row.get('故事线', '主线').strip()
        if row.get('叙事') == '穿越':
            lines[label] = {}
        known = lines.setdefault(label, {})
        n = row['chapter']
        updates = {}
        for key, value in row.get('认知', {}).items():
            name, _, topic = key.partition('/')
            name = aliases.get(name.strip(), name.strip())
            topic = topic.strip()
            if name in registered and topic:
                updates.setdefault((name, topic), set()).add(value.strip() in ('知道', '已知', '知情'))
        for (name, topic), states in updates.items():
            if states == {True}:
                known.setdefault(name, {})[topic] = n
            else:
                known.get(name, {}).pop(topic, None)
                if warn and len(states) > 1:
                    warn(n, '认知', f'「{name}/{topic}」同章认知冲突，已从人物视角排除，请核对本名和别名。', True)
    known = lines.get(storyline, {})
    return aliases, {name: [dict(topic=topic, chapter=n) for topic, n in known.get(name, {}).items()]
                     for name in names}


def review(n, facts, state, origins, sources, groups, warn):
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
    for pair in facts.get('关系', {}):
        parts = pair.split('/')
        if len(parts) != 2 or not all(p.strip() for p in parts) or parts[0].strip() == parts[1].strip():
            warn(n, '关系', f'「{pair}」请用两个不同的人物标记，格式为甲/乙。')
        elif '/'.join(reversed(parts)) in state['关系'] or '/'.join(reversed(parts)) in facts['关系']:
            warn(n, '关系', f'「{pair}」与已有记录顺序相反，若为同一条关系请沿用原顺序。')
    for key, status in facts.get('伏笔', {}).items():
        previous = state['伏笔'].get(key)
        if not clue_closed(status) and clue_closed(previous):
            warn(n, '伏笔', f'「{key}」此前{clue_stage(previous)}，请核对是否为新线索，旧期限已清除。')
            state['期限'].pop(key, None)
            sources.pop(('期限', key), None)
