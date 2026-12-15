"""只分析本章之前已保存的直接引语。"""
from collections import Counter
import re

import memory
import identity


def samples(root, n, name):
    if not isinstance(name, str) or not name.strip() or len(name) > 40:
        raise ValueError('请先填写人物名')
    speaker = re.escape(identity.base(name.strip()))
    verb = r'(?:轻声|小声|低声|大声|笑着|冷冷地|笑|反|追|回)?(?:说道|问道|答道|喊道|回答|说|问|答|喊|道)'
    quote = r'[“「"]([^“”「」"\r\n]+)[”」"]'
    pattern = re.compile(r'(?:^|[。！？!?；\n])\s*' + speaker + verb + r'\s*[：:]\s*' + quote)
    result = []
    with memory.database(root) as db:
        for row in db.execute('SELECT id,n,body FROM current WHERE n<? ORDER BY n DESC', (n,)):
            for match in pattern.finditer(row['body']):
                line = match[1].strip()
                if line and len(line) <= 500:
                    result.append(dict(id=f"{row['id']}.{match.start(1)}", chapter=row['n'], text=line))
                    if len(result) == 50:
                        return result
    return result


def describe(rows, chosen):
    if not isinstance(chosen, list) or not chosen or any(not isinstance(i, str) for i in chosen):
        raise ValueError('请勾选前文台词')
    lines = [r['text'] for r in rows if r['id'] in chosen]
    if len(lines) != len(chosen):
        raise ValueError('台词或章节版本已变化，请重新分析口吻')
    return summarize(lines)


def summarize(lines, *, openings=True):
    sentences = [s for line in lines for s in re.findall(r'[^。！？!?…]+[。！？!?…]*', line)]
    if not sentences:
        raise ValueError('样本里没有可分析的句子')
    words = [re.sub(r'[\W_]', '', s) for s in sentences]
    size = sum(map(len, words)) / len(sentences)
    questions = sum('？' in s or '?' in s for s in sentences)
    info = [f'前文 {len(lines)} 条台词，平均每句约 {size:.0f} 字，{len(sentences)} 句中有 {questions} 句疑问句']
    endings = Counter(s[-1] for s in words if s and s[-1] in '啊嘛呢吧呀啦呗哦哎哇哟吗呐咯')
    starts = Counter(m[1] for line in lines if (m := re.match(r'([\u4e00-\u9fff]{1,6})[，,！!。]', line)))
    for label, stats in [('句末语气词', endings), ('重复开头', starts)]:
        if not openings and label == '重复开头':
            continue
        phrases = [f'「{word}」{count}次' for word, count in stats.most_common(3) if count >= 2]
        if phrases:
            info.append(label + '、'.join(phrases))
    return '，'.join(info) + '。'
