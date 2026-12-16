"""本章草稿的本地复核。人物依据止于本章，文风样本只取勾选的前文。"""
from collections import defaultdict
import json
import re

import book_notebook
import editorial
import identity
import memory
import recall
import voice_stats


CLICHES = ('难以言喻', '不由自主地', '说时迟那时快', '毋庸置疑', '众所周知', '一股莫名的',
           '一抹意味深长的', '空气仿佛凝固', '嘴角勾起一抹', '眼底闪过一丝')
SUMMARY = ('这意味着', '说到底', '总而言之', '综上所述', '由此可见', '毫无疑问', '这一切都说明')
MANNER = {'谨慎': ('贸然', '不假思索', '毫不犹豫'), '胆小': ('挺身而出', '自告奋勇'),
          '沉默寡言': ('滔滔不绝', '侃侃而谈'), '冷静': ('暴跳如雷', '歇斯底里'),
          '冲动': ('深思熟虑', '反复权衡'), '吝啬': ('慷慨解囊', '一掷千金')}
SPEECH = re.compile(r'(?:低声|小声|大声|笑着|轻声|冷冷地)?(?:说道|问道|答道|喊道|回答|说|问|答|喊|道)\s*[：:]\s*(?:“([^”\n]+)”|「([^」\n]+)」|"([^"\n]+)")')


def behavior(timeline, body):
    draft = timeline[-1]
    line = draft.get('故事线', '主线').strip()
    if draft.get('叙事') in ('回忆', '穿越'):
        return
    people, aliases = identity.cast(timeline)
    registered = set(people)
    labels = defaultdict(set)
    for row in timeline:
        for name in row.get('人物', {}):
            labels[identity.base(name)].add(name)
            labels[name].add(name)
        for alias in row.get('别名', {}):
            labels[alias].add(aliases.get(alias))
    traits, goals, life, knowledge = {}, {}, {}, defaultdict(dict)
    for row in timeline:
        if row.get('故事线', '主线').strip() != line or row.get('叙事') == '回忆':
            continue
        if row.get('叙事') == '穿越':
            traits.clear()
            goals.clear()
            life.clear()
            knowledge.clear()
        n = row['chapter']
        for name, fields in row.get('人物', {}).items():
            if name not in registered:
                continue
            if '性格' in fields:
                old = traits.get(name)
                value = fields['性格']
                if row is draft and old and old[0] != value:
                    yield dict(kind='性格变化', name=name, source=old[1],
                               note=f'性格从「{old[0]}」变为「{value}」，核对转折经历和铺垫。')
                traits[name] = value, n
            if '生死' in fields:
                life[name] = fields['生死'], n
        motives = set()
        for key in row.get('状态', {}):
            person, _, field = key.partition('/')
            if field.strip() == '动机':
                motives.add(aliases.get(person.strip(), person.strip()))
        for key, value in row.get('状态', {}).items():
            name, _, field = key.partition('/')
            name = aliases.get(name.strip(), name.strip())
            if field.strip() != '目标' or name not in registered:
                continue
            old = goals.get(name)
            if row is draft and old and old[1] != n and old[0] != value and name not in motives:
                yield dict(kind='动机', name=name, source=old[1],
                           note=f'目标从「{old[0]}」变为「{value}」，请核对原因或登记「{name}/动机」。')
            goals[name] = value, n
        updates = defaultdict(set)
        for key, value in row.get('认知', {}).items():
            name, _, topic = key.partition('/')
            name, topic = name.strip(), topic.strip()
            if topic:
                updates[aliases.get(name, name), topic].add(value.strip())
        for (name, topic), values in updates.items():
            if len(values) == 1 and values <= {'不知', '不知道', '不知情', '怀疑'}:
                knowledge[name][topic] = next(iter(values)), n
            else:
                knowledge[name].pop(topic, None)
    if not labels:
        return
    # 只在句首认人，避免从长姓名中截取部分。未标明身份的重名台词单独列出。
    names = '|'.join(map(re.escape, sorted(labels, key=len, reverse=True)))
    pattern = re.compile(r'(?:^|[。！？!?；\n”」])[^\S\n]*(' + names + ')')
    for hit in pattern.finditer(body):
        start, end = hit.span(1)
        speech = SPEECH.match(body, end)
        options = labels[hit[1]]
        if len(options) != 1 or not options <= registered:
            if speech:
                yield dict(kind='称呼待核对', name=hit[1], span=[start, speech.end()],
                           note='称呼对应的档案不明确，跳过认知判断。')
            continue
        name = next(iter(options))
        if speech:
            quote = next(s for s in speech.groups() if s)
            span = [start, speech.end()]
            if name in life and life[name][0] == '死亡' and life[name][1] < draft['chapter']:
                yield dict(kind='出场', name=name, span=span, source=life[name][1],
                           note='此前登记为死亡，请核对是否为录音、回忆或已复活。')
            for topic, (status, source) in knowledge.get(name, {}).items():
                if topic in quote and not re.search(r'不知道|不清楚|不知情|[？?]', quote):
                    yield dict(kind='认知', name=name, span=span, source=source,
                               note=f'「{topic}」登记为「{status}」，核对说话前是否已获知，或在试探对方。')
        trait, source = traits.get(name, ('', None))
        for word in re.split(r'[、，,。；;\s]+', trait):
            for action in MANNER.get(word, ()):
                if body.startswith(action, end):
                    sentence = re.compile(r'[^。！？!?；\n]*[。！？!?；]?').match(body, end)
                    yield dict(kind='行为', name=name, source=source, span=[start, sentence.end()],
                               note=f'「{word}」与「{action}」形成反差，核对压力、动机或人物成长。')


def prose(body):
    previous = ''
    for hit in re.finditer(r'[^。！？!?\n]+[。！？!?]*[”」"]*', body):
        sentence = hit[0].strip()
        if not sentence or sentence.startswith('#'):
            previous = ''
            continue
        start = hit.start() + len(hit[0]) - len(hit[0].lstrip())
        span = [start, start+len(sentence)]
        words = [word for word in CLICHES if word in sentence]
        if words:
            yield dict(kind='套话', span=span, polish='减少套话',
                       note='、'.join(words) + '，可保留具体动作，删掉空泛形容。')
        if sentence.startswith(SUMMARY):
            yield dict(kind='总结腔', span=span, polish='减少套话', note='看看上文能否让读者自行得出结论。')
        if ('不是' in sentence and '而是' in sentence.partition('不是')[2] or
                '不仅' in sentence and '更是' in sentence.partition('不仅')[2]):
            yield dict(kind='模板句式', span=span, polish='调整节奏', note='检查转折是否必要，试着直接写结果。')
        if previous and (sentence == previous or (len(sentence) >= 4 and sentence[:4] == previous[:4])):
            yield dict(kind='相邻重复', span=span, polish='调整节奏',
                       note='与上一句相同或开头连续四字相同，有意排比可以保留。')
        previous = sentence


def metrics(body):
    data = editorial.style(body)
    data['段均汉字'] = round(data['汉字'] / max(1, data['段落']), 1)
    data['问句'] = len(re.findall('[？?]+', body))
    return data


def samples(root, n, data):
    with memory.database(root) as db:
        book_notebook.ensure_table(db)
        row = db.execute("SELECT rev,value FROM notebook WHERE scope='author' AND id='samples'").fetchone()
        rev, saved = (row['rev'], json.loads(row['value'])) if row else (0, [])
        rows = [dict(r) for r in db.execute('SELECT n,id,substr(body,1,45) AS heading FROM current WHERE n<? ORDER BY n DESC', (n,))]
        eligible = {r['id'] for r in rows}
        if data['op'] == 'author_save':
            chosen = data['chapters']
            if data.get('rev') != rev:
                raise ValueError('文风样本已在其他窗口修改，请重新打开')
            if (not isinstance(chosen, list) or any(type(i) is not int or i not in eligible for i in chosen)
                    or len(chosen) != len(set(chosen))):
                raise ValueError('样本已变化，请重新打开')
            # 在前章编辑时保留尚未到达的样本，过期版本不自动替换。
            later = {r['id'] for r in db.execute('SELECT id FROM current WHERE n>=?', (n,))}
            saved = chosen + [i for i in saved if i in later]
            rev += 1
            db.execute("INSERT OR REPLACE INTO notebook(scope,id,rev,value) VALUES('author','samples',?,?)",
                       (rev, json.dumps(saved)))
        return dict(rows=rows, rev=rev, chosen=[i for i in saved if i in eligible], skipped=len(set(saved)-eligible))


def profile(root, n, chosen):
    if (not isinstance(chosen, list) or not chosen or any(type(i) is not int for i in chosen)
            or len(set(chosen)) != len(chosen)):
        raise ValueError('请勾选前文章节')
    selected = set(chosen)
    with memory.database(root) as db:
        rows = [r for r in db.execute('SELECT n,id FROM current WHERE n<? ORDER BY n', (n,)) if r['id'] in selected]
        if len(rows) != len(chosen):
            raise ValueError('样本版本已变化或不属于前文，请重新勾选')
        body = '\n'.join(db.execute('SELECT body FROM versions WHERE id=?', (r['id'],)).fetchone()[0] for r in rows)
    data = metrics(body)
    if not data['汉字']:
        raise ValueError('样本没有可分析的汉字')
    # 仅统计固定虚词，防止把人名、剧情或秘密作为高频词送入模型。
    words = ('却', '便', '竟', '才', '倒', '仍', '仿佛', '似乎', '忽然', '然后', '于是', '毕竟', '或许', '只好')
    counts = sorted(((body.count(w), w) for w in words), reverse=True)
    common = [f'{w}（{count}次）' for count, w in counts[:3] if count >= 2]
    text = (f"个人文风参考，前文{len(rows)}章共{data['汉字']}字，平均句长{data['平均句长']}字符，"
            f"段均{data['段均汉字']}字，对白占比{data['对话占比']:.1%}，共{data['问句']}处问号。")
    if common:
        text += '常用衔接词有' + '、'.join(common) + '。'
    return dict(metrics=data, text=text + '参考行文节奏和措辞习惯，按场景调整，不机械凑数。')


def inspect(root, n, data):
    facts, body = data['facts'], data['body']
    if not isinstance(body, str):
        raise ValueError('请填写正文')
    memory.validate(facts)
    with memory.database(root) as db:
        timeline, versions = [], {}
        for r in db.execute('SELECT n,id,facts FROM current WHERE n<? ORDER BY n', (n,)):
            timeline.append(dict(chapter=r['n'], **json.loads(r['facts'])))
            versions[r['n']] = r['id']
        timeline.append(dict(chapter=n, **facts))
        people, style = list(behavior(timeline, body)), list(prose(body))
        seen = defaultdict(int)
        line = facts.get('故事线', '主线').strip()
        for row in people + style:
            evidence = dict(row)
            if 'span' in row:
                a, b = evidence.pop('span')
                evidence['quote'] = body[a:b]
                if row['kind'] == '相邻重复':
                    evidence['previous'] = body[max(0, a-80):a]
            source = row.get('source')
            origin = facts if source == n or not row.get('span') else versions.get(source)
            if source is not None:
                evidence['version'] = versions.get(source)
            key = recall.digest([line, origin, evidence])
            seen[key] += 1
            row['id'] = f'{key}.{seen[key]}'
        book_notebook.ensure_table(db)
        scope = f'craft/{n}'
        marks = {r['id']: r['value'] for r in db.execute('SELECT id,value FROM notebook WHERE scope=?', (scope,))}
        if data.get('op') == 'craft_mark':
            key, decision = data['id'], data['decision']
            if decision not in ('刻意安排', '误报', '') or not any(r['id'] == key for r in people + style):
                raise ValueError('提示或依据已变化，请重新复核')
            if marks.get(key, '') != data.get('before'):
                raise ValueError('其他窗口已修改标记，请重新打开')
            if decision:
                db.execute('INSERT OR REPLACE INTO notebook(scope,id,rev,value) VALUES(?,?,1,?)', (scope, key, decision))
            else:
                db.execute('DELETE FROM notebook WHERE scope=? AND id=?', (scope, key))
            marks[key] = decision
        for row in people + style:
            row['mark'] = marks.get(row['id'], '')
    return dict(people=people, prose=style, metrics=metrics(body), line=line, mode=facts.get('叙事', '顺叙'))


TURN = re.compile('突然|忽然|竟然|没想到|原来|却|反而|直到|终于')
CONFLICT = re.compile('拒绝|威胁|争吵|追赶|拦住|逼问|阻止|反击|逃走|冲突|争执|夺走|袭击|对峙')


def pacing(rows):
    quiet = 0
    for row, body in rows:
        stats = metrics(body)
        changes = sum(len(row.get(k, {})) for k in ('状态', '关系', '认知', '伏笔', '收支', '规则'))
        turns, conflicts = TURN.findall(body), CONFLICT.findall(body)
        quiet = quiet + 1 if stats['汉字'] and not (turns or conflicts or changes) else 0
        signals = '、'.join(dict.fromkeys(turns + conflicts))
        note = (f"{stats['汉字']} 字，句长 {stats['平均句长']}，对白 {stats['对话占比']:.0%}。"
                f'冲突词 {len(conflicts)} 处，转折词 {len(turns)} 处，事实 {changes} 项。')
        if signals:
            note += '命中「' + signals + '」。'
        if quiet > 1:
            note += f'连续 {quiet} 章没有这些推进线索。若在铺垫，看看人物处境或读者期待有何变化。'
        if row is rows[-1][0] and body.strip():
            note += '章末「' + body.strip()[-45:] + '」读者会带着什么问题翻页？'
        yield dict(kind='第' + str(row['chapter']) + '章' + (' · 草稿' if row is rows[-1][0] else ''), note=note)


def clue_suggestions(rows, body):
    n = rows[-1]['chapter']
    active, due, sources = {}, {}, {}
    next_stage = {'埋入': '暗示或强化', '暗示': '强化或揭晓', '强化': '揭晓或已回收', '揭晓': '已回收'}
    for row in rows:
        for key, status in row.get('伏笔', {}).items():
            if identity.clue_closed(status):
                active.pop(key, None)
                due.pop(key, None)
                sources.pop(key, None)
            else:
                active[key] = status
                sources[key] = row['chapter']
        for key, chapter in row.get('期限', {}).items():
            if not identity.clue_closed(row.get('伏笔', {}).get(key, '')):
                due[key] = chapter
                sources.setdefault(key, row['chapter'])
    for key in sorted(sources, key=lambda k: (due.get(k, float('inf')), k)):
        title = key.strip()
        start = body.find(title) if title else -1
        deadline = due.get(key)
        if not title or (start < 0 and (deadline is None or deadline > n)):
            continue
        reasons = []
        if deadline:
            reasons.append(('已逾期' if deadline < n else '本章到期' if deadline == n else '计划回收') + f'（第{deadline}章）')
        row = dict(name=key, source=sources[key])
        if start >= 0:
            reasons.append('草稿提及')
            row['span'] = [start, start + len(title)]
        stage = identity.clue_stage(active.get(key, ''))
        step = f'下一步可推进至{next_stage[stage]}。' if stage in next_stage else ''
        suggestion = '可在此处呼应前文，核对是否已给读者足够线索。' if start >= 0 else '核对本章是否需要揭晓，或调整期限。'
        yield dict(row, kind=' · '.join(reasons), note=active.get(key, '仅登记期限') + '。' + step + suggestion)


def speakers(timeline):
    people, aliases = identity.cast(timeline)
    registered = set(people)
    labels = defaultdict(set)
    for name in people:
        labels[name].add(name)
        labels[identity.base(name)].add(name)
    for row in timeline:
        for alias in row.get('别名', {}):
            labels[alias].add(aliases.get(alias))
    # 档案标记仅在后台区分身份，裸名不明时不累计台词。
    return {key: next(iter(names)) for key, names in labels.items()
            if len(names) == 1 and names <= registered and key}


def speech_stats(rows, labels):
    if not labels:
        return {}
    names = '|'.join(map(re.escape, sorted(labels, key=len, reverse=True)))
    pattern = re.compile(r'(?:^|[。！？!?；\n”」])[^\S\n]*(' + names + ')')
    quotes = defaultdict(list)
    for _, body in rows:
        for hit in pattern.finditer(body):
            speech = SPEECH.match(body, hit.end())
            if speech:
                text = next(s for s in speech.groups() if s)
                if re.search(r'\w', text):
                    quotes[labels[hit[1]]].append(text)
    return {name: voice_stats.summarize(lines, openings=False)
            for name, lines in quotes.items()}


def scene(root, n, data):
    facts, body = data['facts'], data['body']
    memory.validate(facts)
    if not isinstance(body, str):
        raise ValueError('请填写正文')
    line = facts.get('故事线', '主线').strip()
    with memory.database(root) as db:
        timeline = [dict(chapter=r['n'], **json.loads(r['facts'])) for r in
                    db.execute('SELECT n,facts FROM current WHERE n<? ORDER BY n', (n,))]
        stamp = memory.latest_revision(db, n-1)
        draft = dict(chapter=n, **facts)
        rows = []
        for row in timeline + [draft]:
            if row.get('故事线', '主线').strip() != line:
                continue
            if row.get('叙事') == '穿越':
                rows.clear()
            if row.get('叙事') != '回忆' or row is draft:
                rows.append(row)
        recent = [(r, db.execute('SELECT body FROM current WHERE n=?', (r['chapter'],)).fetchone()[0])
                  for r in rows[:-1][-3:]]
    labels = speakers(timeline)
    past = speech_stats(recent, labels)
    current = speech_stats([(draft, body)], speakers(timeline + [draft]))
    voices = []
    for name in sorted(past.keys() | current.keys()):
        note = past.get(name, '近期无明确台词。') + '\n' + current.get(name, '本章未识别到明确台词。').replace('前文', '本章', 1)
        voices.append(dict(kind='对白', name=name, note=note, hint=past.get(name)))
    return dict(voices=voices, stamp=stamp, pacing=list(pacing(recent + [(draft, body)])),
                clues=[] if facts.get('叙事') == '回忆' else list(clue_suggestions(rows, body)))


def ensemble(root, n, choice, line):
    if not isinstance(choice, dict) or choice.get('line') != line:
        raise ValueError('故事线已变化，请重新选择对白指纹')
    names = choice.get('names')
    if not isinstance(names, list) or not names or not all(isinstance(name, str) for name in names):
        raise ValueError('请重新选择对白指纹')
    report = scene(root, n, dict(facts={'故事线': line}, body=''))
    hints = [f"仅限「{v['name']}」的台词，{v['hint']}" for v in report['voices'] if v['name'] in names and v['hint']]
    if report['stamp'] != choice.get('stamp') or len(hints) != len(names):
        raise ValueError('前文已变化，请重新选择对白指纹')
    return '对白指纹，仅在人物出场且身份明确时参考，保留各自语气，不增加人物。' + ''.join(hints)
