"""生成审稿任务、统计文风，按明确提供的本地配置分发模型任务。"""
import json
from pathlib import Path
import re
import subprocess

from export import chapter
import memory as m
import identity
from review import inspect_chapter

ROLES = {
    '连贯性编辑': '核对人物认知、时间、位置和资源。指出矛盾依据及对应章号。',
    '网文编辑': '检查冲突升级、情绪兑现、章末悬念和重复桥段。',
    '总编': '判断本章是否推进主线，伏笔是否公平，列出最值得保留的一场戏。',
    '普通读者': '标出第一次感到困惑或想跳读的位置，解释原因。',
    '润色编辑': '结合前文统计和人物口吻找出文风突变，给出局部修改示例。',
    '主笔': '综合其他意见，区分有依据的事实错误和风格偏好，给出修订顺序。',
}


def style(text):
    lines = [s.strip() for s in text.splitlines() if s.strip() and not s.startswith('#')]
    body = ''.join(lines)
    sentences = [s for s in re.split(r'[。！？!?]+[”」"]?', body) if s.strip()]
    dialogue = re.findall(r'“([^”]*)”|「([^」]*)」|"([^"]*)"', body)
    return {'汉字': len(re.findall(r'[一-龥]', body)), '段落': len(lines),
            '平均句长': round(sum(map(len, sentences)) / max(1, len(sentences)), 1),
            '对话占比': round(sum(len(''.join(x)) for x in dialogue) / max(1, len(body)), 3)}


def stats(root, until=None):
    with m.database(root) as db:
        rows = db.execute('SELECT n,body FROM current WHERE n<=? ORDER BY n',
                          (until if until is not None else 2**63-1,))
        trend = [dict(章号=r['n'], **style(r['body'])) for r in rows]
    return dict(章节数=len(trend), 总字数=sum(r['汉字'] for r in trend), 趋势=trend)


def model_call(config, role, task):
    argv = config.get(role, config.get('默认'))
    if not isinstance(argv, list) or not argv or not all(isinstance(v, str) for v in argv):
        raise ValueError(f'请给 {role} 提供程序和参数列表')
    if not Path(argv[0]).is_absolute():
        raise ValueError('模型程序需使用绝对路径')
    response = subprocess.run(argv, input=json.dumps(task, ensure_ascii=False), encoding='utf8',
                              capture_output=True, timeout=config.get('超时秒数', 180))
    if response.returncode or not response.stdout.strip():
        raise ValueError(f'{role} 没有返回有效结果，退出码 {response.returncode}')
    return response.stdout.strip()


def review(root, n, full=False, models=None, query=''):
    text = chapter(root, n).read_text(encoding='utf-8-sig')
    report = inspect_chapter(root, text, n)
    if models is not None:
        # 资料来源及自填说明只留本机，外部审稿只给正文命中位置和参考年份。
        era = report['era']
        era['hits'] = [dict(line=r['line'], year=r['year'], text=text[r['start']:r['end']]) for r in era['hits']]
    if report['errors']:
        raise ValueError('，'.join(report['errors']))
    with m.database(root) as db:
        row = db.execute('SELECT facts FROM current WHERE n=?', (n,)).fetchone()
    label = json.loads(row['facts']).get('故事线', '主线') if row else '主线'
    packet = dict(章号=n, 正文=text, 写前记忆=m.context(root, n, query, storyline=label),
                  格式检查=report, 本章文风=style(text), 前文趋势=stats(root, n-1)['趋势'][-5:])
    settings = root / '项目文件/作品.json'
    if settings.is_file():
        packet['创作要求'] = json.loads(settings.read_text(encoding='utf-8-sig'))
    tasks = dict(list(ROLES.items())[:6 if full else 2])
    if models is None:
        return dict(任务=tasks, 材料=packet)
    results = {}
    for role, prompt in tasks.items():
        materials = dict(packet)
        if role == '主笔':
            materials['编辑意见'] = results.copy()
        results[role] = model_call(models, role, dict(角色=role, 指令=prompt + '只给建议，引用原文依据。材料未明确的关系、身份和动机应标为推测，不能判定为矛盾。', 材料=materials))
    return results


def extract(root, n, models):
    prompt = ('提取本章变化，只输出一个 JSON 对象。摘要、时间、地点是字符串。'
              '状态、前提、关系、伏笔、认知、知情前提为字符串到字符串的映射。'
              '前提是章前必需状态，知情前提是章前必需认知。认知键用人物/秘密，关系键用甲/乙。'
              '收支是资源到整数增量的映射，期限是伏笔到预计回收章号的映射。'
              '伏笔按生命周期阶段填埋入、暗示、强化、揭晓、已回收或已废弃。物品、势力、地点、伏笔和期限沿用完整括号标记。不能确定的字段省略。')
    with m.database(root) as db:
        revision = m.latest_revision(db, n)
        old = db.execute('SELECT facts FROM current WHERE n=?', (n,)).fetchone()
    text = chapter(root, n).read_text(encoding='utf-8-sig')
    saved = json.loads(old['facts']) if old else {}
    context = m.context(root, n, storyline=saved.get('故事线', '主线'))
    result = model_call(models, '记录员', dict(指令=prompt, 正文=text, 章前=context))
    facts = json.loads(result, object_pairs_hook=identity.unique)
    if isinstance(facts, dict):
        facts.pop('长篇记忆', None)
    m.validate(facts)
    if not facts:
        raise ValueError('未提取到事实，请检查返回值')
    # 记录员只提取旧格式字段，保留作者在工作台登记的设定。
    if old:
        for key, value in saved.items():
            if key in ('长篇记忆', '日期', '相隔天数', '故事线', '时刻', '季节', '叙事', '人物', '规则', '规则前提', '别名'):
                facts[key] = value
            elif key in ('状态', '前提'):
                for name, item in value.items():
                    if '/能力/' in name:
                        facts.setdefault(key, {})[name] = item
            elif key in ('伏笔', '期限', '收支'):
                for name, item in value.items():
                    if identity.base(name) != name:
                        if facts.setdefault(key, {}).get(name, item) != item:
                            raise ValueError(f'「{name}」与本章已登记的{key}不同，请在工作台核对')
                        facts[key][name] = item
    tracked = identity.candidate_labels(context['state'], saved, facts)
    for kind, name in identity.entities(facts):
        issue = identity.check_entity(tracked, kind, name)
        if issue:
            raise ValueError(issue)
    groups = identity.labels({**context['state']['人物'], **facts.get('人物', {})})
    for group, values in facts.items():
        if isinstance(values, dict):
            for key, value in values.items():
                issue = identity.ambiguous(groups, group, key, value)
                if issue:
                    raise ValueError(issue)
    return m.save(root, n, facts, expected=text, expected_revision=revision)


def branch(root, n, dest):
    from novel import init
    with m.database(root) as db:
        rows = db.execute('SELECT * FROM current WHERE n<=? ORDER BY n', (n,)).fetchall()
        parts = [part for part in m.volumes(db) if part['first'] <= n]
    if not rows or rows[-1]['n'] != n:
        raise ValueError('分支起点尚未入库')
    config = root / '项目文件/作品.json'
    options = json.loads(config.read_text(encoding='utf-8-sig')) if config.exists() else {}
    init(dest, options.get('genre', '通用'), options.get('pov', '作者自定'))
    with m.database(dest) as db:
        for row in rows:
            path = dest / '正文卷' / chapter(root, row['n']).name
            path.write_text(row['body'], encoding='utf8')
            m.record(db, row['n'], row['body'], json.loads(row['facts']))
        if parts:
            db.execute('CREATE TABLE volumes (first INTEGER PRIMARY KEY, title TEXT NOT NULL)')
            db.executemany('INSERT INTO volumes VALUES(:first,:title)', parts)
        m.publish_memory(dest, db, m.overview(db))
    return dict(目录=str(dest), 章节数=len(rows))
