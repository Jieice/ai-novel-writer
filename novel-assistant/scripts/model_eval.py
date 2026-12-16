"""统一样章的多模型写作评测。先核对发送材料，再逐个调用并从文笔、逻辑、人物一致与成本维度打分。"""
import json
from pathlib import Path
import re
import subprocess
import time
from uuid import uuid4

import book_notebook
import craft
import editorial
import era_audit
import identity
import lexicon
import memory
import model_api
import recall
import recorder
from review import inspect_text
import team
import world


META_PATTERNS = (
    (re.compile(r'^\s*#{1,6}\s+\S', re.M), '输出包含 Markdown 标题'),
    (re.compile(r'```'), '输出包含代码块标记'),
    (re.compile(r'^\s*(?:续写|润色|修改说明|改写如下|续写如下|【(?:分析|说明|总结)】|注[：:])', re.M), '输出包含非正文说明前缀'),
)
PROSE_PENALTY = {'套话': 8, '总结腔': 8, '模板句式': 5, '相邻重复': 6}
CHAR_PENALTY = {'出场': 25, '认知': 20, '行为': 10, '称呼待核对': 5}


def clamp(score):
    return max(0, min(100, int(round(score))))


def estimate_cost(usage, rate):
    if not isinstance(usage, dict) or not isinstance(rate, list) or len(rate) != 2:
        return None
    prompt, completion = usage.get('prompt_tokens'), usage.get('completion_tokens')
    if type(prompt) is not int or type(completion) is not int:
        return None
    return round((prompt * rate[0] + completion * rate[1]) / 1_000_000, 6)


def evaluate_text(root, n, body, generated, mode, selection, facts, *, selection_start=None):
    if not isinstance(generated, str) or not generated.strip():
        raise ValueError('模型未返回有效文本')
    memory.validate(facts)
    clean = generated.strip()
    if mode == '润色':
        if not selection or selection not in body:
            raise ValueError('润色选段不存在于正文中')
        pos = body.index(selection) if selection_start is None else selection_start
        if type(pos) is not int or pos < 0 or not body.startswith(selection, pos):
            raise ValueError('润色选段位置无效')
        merged = body[:pos] + clean + body[pos + len(selection):]
        gen_start, gen_end = pos, pos + len(clean)
    else:
        sep = '\n' if body and not body.endswith('\n') else ''
        merged = body + sep + clean
        gen_start = len(body) + len(sep)
        gen_end = gen_start + len(clean)

    with memory.database(root) as db:
        timeline = [dict(chapter=r['n'], **json.loads(r['facts']))
                    for r in db.execute('SELECT n,facts FROM current WHERE n<? ORDER BY n', (n,))]
        draft = dict(chapter=n, **facts)
        full_timeline = timeline + [draft]
        report = memory.replay(
            [dict(n=r['chapter'], facts=json.dumps({k: v for k, v in r.items() if k != 'chapter'}))
             for r in full_timeline],
            writing=n, volumes=memory.volumes(db),
        )
    book_key = str(root.resolve())
    with lexicon.storage() as db:
        info = lexicon.story(db, book_key, n)
        era_index = era_audit.build_index(db, book_key)
    year = info['chapterYear'] or (int(report['date'][:4]) if report.get('date') else info['bookYear'])

    # 1. 文笔分
    prose_score = 100
    prose_notes = []
    for item in craft.prose(clean):
        penalty = PROSE_PENALTY.get(item['kind'], 5)
        prose_score -= penalty
        excerpt = clean[item['span'][0]:item['span'][1]] if 'span' in item else ''
        prose_notes.append(f"{item['kind']}（-{penalty}）：{excerpt[:32]} · {item['note']}")
    checked = inspect_text(clean, n)
    for err in checked['errors']:
        prose_score -= 10
        prose_notes.append(f'格式问题（-10）：{err}')
    for warn in checked['notes']:
        prose_score -= 3
        prose_notes.append(f'格式提醒（-3）：{warn}')
    stats = craft.metrics(clean)
    if mode == '续写' and stats['汉字'] < 30:
        prose_score -= 15
        prose_notes.append(f"篇幅偏短（-15）：仅 {stats['汉字']} 字")

    # 2. 逻辑与连贯分
    logic_score = 100
    logic_notes = []
    if mode == '续写' and body.strip():
        tail_sentences = [s.strip() for s in re.split(r'[。！？!?\n]+', body.strip()) if len(s.strip()) >= 10]
        if tail_sentences and clean.startswith(tail_sentences[-1]):
            logic_score -= 20
            logic_notes.append(f'开头重复上文尾句（-20）：{tail_sentences[-1][:28]}')
        repeated = 0
        for sentence in re.split(r'[。！？!?\n]+', clean):
            s = sentence.strip()
            if len(s) >= 15 and s in body:
                logic_score -= 12
                logic_notes.append(f'与已有正文重复（-12）：{s[:28]}')
                repeated += 1
                if repeated >= 3:
                    break
    for pattern, label in META_PATTERNS:
        if pattern.search(clean):
            logic_score -= 12
            logic_notes.append(f'{label}（-12）')
    tagged_names = [name for name in report['state']['人物'] if name != identity.base(name)]
    for name in tagged_names:
        if name in clean:
            logic_score -= 10
            logic_notes.append(f'正文带出内部档案标记「{name}」（-10）')
    if year:
        era_hits = era_audit.scan(clean, year, *era_index)['hits']
        for hit in era_hits[:5]:
            logic_score -= 10
            logic_notes.append(f"年代疑点（-10）：{year}年出现「{hit['title']}」（{hit['year']}年{hit['event']}）")

    # 3. 人物一致分
    char_score = 100
    char_notes = []
    for item in craft.behavior(full_timeline, merged):
        span = item.get('span')
        if span and (span[1] <= gen_start or span[0] >= gen_end):
            continue
        if not span:
            continue
        penalty = CHAR_PENALTY.get(item['kind'], 8)
        char_score -= penalty
        excerpt = merged[span[0]:span[1]].strip()
        char_notes.append(f"{item['kind']}（-{penalty}）：{item['name']} · {excerpt[:30]} · {item['note']}")

    prose_final = clamp(prose_score)
    logic_final = clamp(logic_score)
    char_final = clamp(char_score)
    total = round(prose_final * 0.35 + logic_final * 0.35 + char_final * 0.30, 1)
    return dict(
        total=total,
        prose=prose_final,
        logic=logic_final,
        character=char_final,
        metrics=stats,
        findings=dict(prose=prose_notes, logic=logic_notes, character=char_notes),
    )


def _selected_models(data, models):
    selected = data.get('selected')
    if (not isinstance(selected, list) or not 1 <= len(selected) <= 6 or len(set(selected)) != len(selected)
            or any(not isinstance(name, str) or name not in models for name in selected)):
        raise ValueError('请选择 1 到 6 个已配置的模型')
    return selected


def _prepare(root, data, models, prepare_write):
    selected = _selected_models(data, models)
    n, body = data.get('n'), data.get('body', '')
    facts = data.get('facts')
    if not isinstance(body, str) or not body.strip():
        raise ValueError('请先填写本章样章正文')
    memory.validate(facts)
    base = recorder.check_version(root, n, data.get('revision'))
    if data.get('base', base) != base:
        raise ValueError('稿件版本已变化，请重新核对评测材料')
    request = dict(data, model=selected[0])
    _, packet = prepare_write(root, request, models)
    revisions = {
        name: models[name].revision if isinstance(models[name], model_api.Profile) else models[name]
        for name in selected
    }
    stamp = recall.digest([
        base, n, packet['模式'], body, packet['选段'], packet['要求'],
        data.get('storyline', '主线'), data.get('perspective', ''), facts,
        packet['写前记忆'], selected, revisions,
    ])
    with lexicon.storage() as db:
        plan = team.read(db, root)
    return selected, base, packet, stamp, plan.get('rates', {})


def preview(root, data, models, prepare_write):
    selected, base, packet, stamp, rates = _prepare(root, data, models, prepare_write)
    targets = []
    for name in selected:
        item = models[name]
        if isinstance(item, model_api.Profile):
            pub = item.public()
            targets.append(dict(name=name, kind='api', model=pub['model'], url=pub['url'],
                                ready=pub['ready'], revision=pub['revision'], rate=rates.get(name)))
        else:
            targets.append(dict(name=name, kind='local', model=Path(item[0]).name, url='本地命令',
                                ready=True, revision=None, rate=rates.get(name)))
    return dict(
        stamp=stamp,
        base=base,
        memory=packet['写前记忆'],
        packet=dict(模式=packet['模式'], 要求=packet['要求'], 选段=packet['选段']),
        models=targets,
        rates=rates,
    )


def run_one(root, data, models, timeout, prepare_write):
    selected, base, packet, stamp, rates = _prepare(root, data, models, prepare_write)
    if data.get('stamp') != stamp:
        raise ValueError('样章、设定或模型配置已变化，请重新核对发送内容')
    name = data.get('model')
    if not isinstance(name, str) or name not in selected:
        raise ValueError('请选择本轮评测范围内的模型')
    command = models[name]
    usage = {}
    started = time.perf_counter()
    if isinstance(command, model_api.Profile):
        if data.get('profileRevision') != command.revision:
            raise ValueError('模型配置已变化，请重新核对发送内容')
        text = model_api.complete(command, packet, timeout, usage=usage)
    else:
        try:
            text = editorial.model_call({name: command, '超时秒数': timeout}, name, packet)
        except subprocess.TimeoutExpired:
            raise ValueError(f'{name} 写作评测超时') from None
        except (OSError, UnicodeError):
            raise ValueError(f'{name} 本地命令启动或输出失败') from None
    elapsed_ms = round((time.perf_counter() - started) * 1000)
    recorder.check_version(root, data['n'], data.get('revision'), base)
    evaluation = evaluate_text(
        root, data['n'], data['body'], text, packet['模式'], packet['选段'], data['facts'],
        selection_start=packet.get('选段起点'),
    )
    cost = estimate_cost(usage, rates.get(name))
    return dict(model=name, text=text.strip(), elapsed_ms=elapsed_ms, usage=usage, cost=cost,
                evaluation=evaluation)


def manage(root, data):
    op = data['op']
    scope = f"evals/{data['n']}"
    with memory.database(root) as db:
        book_notebook.ensure_table(db)
        if op == 'eval_list':
            rows = []
            for row in db.execute('SELECT * FROM notebook WHERE scope=? ORDER BY rowid DESC', (scope,)):
                rows.append(dict(id=row['id'], rev=row['rev'], created=row['created'], **json.loads(row['value'])))
            return dict(rows=rows)
        if op == 'eval_delete':
            key = book_notebook.text(data.get('id'), True)
            row = db.execute('SELECT rev FROM notebook WHERE scope=? AND id=?', (scope, key)).fetchone()
            if not row or row['rev'] != data.get('rev'):
                raise ValueError('评测记录已变化，请重新打开')
            db.execute('DELETE FROM notebook WHERE scope=? AND id=?', (scope, key))
            return dict(ok=True)
        if op == 'eval_store':
            mode = data.get('mode')
            if mode not in ('续写', '润色'):
                raise ValueError('评测模式无效')
            results = data.get('results')
            if not isinstance(results, list) or not results or len(results) > 6:
                raise ValueError('请先完成至少一个模型的评测')
            cleaned = []
            for item in results:
                if not isinstance(item, dict) or not isinstance(item.get('model'), str) or not isinstance(item.get('text'), str):
                    raise ValueError('评测结果格式无效')
                ev = item.get('evaluation')
                if not isinstance(ev, dict) or not all(k in ev for k in ('total', 'prose', 'logic', 'character')):
                    raise ValueError('缺少评分数据')
                cleaned.append(dict(
                    model=item['model'], text=item['text'], elapsed_ms=item.get('elapsed_ms', 0),
                    usage=item.get('usage') or {}, cost=item.get('cost'), evaluation=ev,
                ))
            record = dict(
                mode=mode,
                instruction=book_notebook.text(data.get('instruction', '')),
                perspective=book_notebook.text(data.get('perspective', '')),
                storyline=book_notebook.text(data.get('storyline', '主线'), True),
                results=cleaned,
            )
            key = uuid4().hex
            db.execute('INSERT INTO notebook(scope,id,rev,value) VALUES(?,?,1,?)',
                       (scope, key, json.dumps(record, ensure_ascii=False)))
            return dict(id=key, rev=1)
        raise ValueError('未知评测操作')
