"""作品级提示词和本地参考资料。只在作者启用后将命中片段加入写前记忆。"""
import json
from uuid import uuid4

import book_notebook as notes
import memory
import outline
import recall


DEFAULTS = {
    '大纲规划': outline.PROMPT,
    '续写': '基于正文续写本章，只输出新增正文，不重复已有正文，也不提前引用后文信息。',
    '重写': '重写本章完整正文，结合写前记忆与作者要求推翻重来，只输出重写后的章节标题和正文。',
    '润色': '仅润色选段，保持原意、人物视角与情节事实，只输出润色后的文字。',
    '审稿': '只给审稿建议，引用本章原句作为依据。缺少证据时标为推测，不能将未提供的设定判为矛盾。',
    '卷纲拆章': '按事件因果拆分卷纲，每章有明确目标和阻力，前后衔接，章节结尾留下不同的悬念。',
    '拆书提取': '根据提供的章节反推大纲、世界观和人物。只记录有证据的内容，不补写未知信息。',
    '剧情分析': '找出推动剧情的事件、尚未揭晓的伏笔和改变人物认知的事实。说明每条依据和意义。',
}
ACTIONS = {'prompts_load', 'prompts_save', 'knowledge_load', 'knowledge_upload', 'knowledge_delete',
           'knowledge_settings', 'knowledge_search', 'knowledge_preview'}


def prompt(root, task):
    with memory.database(root) as db:
        _, custom = notes.fetch(db, 'prompts')
    return (custom or {}).get(task, DEFAULTS[task])


def _manage_prompts(db, data):
    rev, items = notes.fetch(db, 'prompts')
    if data['op'] == 'prompts_save':
        proposed = data['prompts']
        if not isinstance(proposed, dict) or proposed.keys() != DEFAULTS.keys():
            raise ValueError('提示词清单不完整或含未知任务')
        items = {k: notes.text(v, True).strip() for k, v in proposed.items() if v != DEFAULTS[k]}
        rev = notes.store(db, 'prompts', items, data['rev'])
    return dict(defaults=DEFAULTS, prompts=DEFAULTS | (items or {}), rev=rev)


def _settings(db):
    rev, settings = notes.fetch(db, 'knowledge')
    return rev, settings or dict(enabled=False, limit=3, query='')


def _search(db, query, limit):
    query = notes.text(query).strip().lower()
    if not query:
        return []
    terms = recall.pairs(query)
    ranked = []
    for row in db.execute("SELECT id,value FROM notebook WHERE scope='reference' ORDER BY rowid DESC"):
        doc = json.loads(row['value'])
        for i, part in enumerate(doc['parts'], 1):
            lower = part.lower()
            exact = query in lower
            shared = len(terms & recall.pairs(lower))
            if exact or shared:
                ranked.append(((exact, shared), dict(name=doc['name'], paragraph=i, text=part)))
    ranked.sort(key=lambda pair: pair[0], reverse=True)
    return [hit for _, hit in ranked[:limit]]


def references(root, data):
    if data.get('perspective') or data.get('mode') not in ('续写', '重写') or data.get('skipReferences'):
        return []
    with memory.database(root) as db:
        _, settings = _settings(db)
        if not settings['enabled']:
            return []
        query = settings['query'] or '\n'.join((data.get('instruction', ''), data.get('body', '')[-500:]))
        return _search(db, query, settings['limit'])


def manage(root, data):
    op = data['op']
    if op == 'knowledge_preview':
        hits = references(root, data)
        return dict(hits=hits, stamp=recall.digest(hits))
    with memory.database(root) as db:
        if op.startswith('prompts_'):
            return _manage_prompts(db, data)
        rev, settings = _settings(db)
        if op == 'knowledge_search':
            return dict(hits=_search(db, notes.text(data['query'], True), settings['limit']))
        if op == 'knowledge_upload':
            name = notes.text(data['name'], True).strip()
            raw = notes.text(data['text'], True)
            if not name.lower().endswith(('.txt', '.md', '.markdown')) or '\0' in raw:
                raise ValueError('请选择 UTF-8 编码的 TXT 或 Markdown 文档')
            # 每段不超过 500 字，沿用续写聚焦的正文窗口。
            parts = [p[i:i+500] for line in raw.splitlines() if (p := line.strip()) for i in range(0, len(p), 500)]
            if not parts:
                raise ValueError('文档中没有可引用的段落')
            notes.store(db, 'reference', dict(name=name, parts=parts), 0, uuid4().hex)
        if op == 'knowledge_delete':
            db.execute("DELETE FROM notebook WHERE scope='reference' AND id=?", (notes.text(data['id'], True),))
        if op == 'knowledge_settings':
            limit = data['limit']
            if type(limit) is not int or not 1 <= limit <= recall.DEFAULT // 500:
                raise ValueError('请将召回数量设为 1 到 16 段')
            settings = dict(enabled=data.get('enabled') is True, limit=limit, query=notes.text(data['query']).strip())
            rev = notes.store(db, 'knowledge', settings, data['rev'])
        docs = []
        for row in db.execute("SELECT id,value FROM notebook WHERE scope='reference' ORDER BY rowid DESC"):
            doc = json.loads(row['value'])
            docs.append(dict(id=row['id'], name=doc['name'], count=len(doc['parts'])))
        return dict(docs=docs, rev=rev, **settings)
