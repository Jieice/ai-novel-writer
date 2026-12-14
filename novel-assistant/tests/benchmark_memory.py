"""从仓库根目录单独运行，使用临时书库测工作台后端中位耗时。"""
import json
import os
from pathlib import Path
from statistics import median
import sys
from tempfile import TemporaryDirectory
from time import perf_counter

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import memory
import novel
import studio


def measure(name, action, rounds=11):
    samples = []
    for _ in range(rounds):
        start = perf_counter()
        value = action()
        samples.append((perf_counter() - start) * 1000)
    print(f'{name} {median(samples):.2f} ms')
    return value


def run(folder):
    os.environ['NOVEL_SLANG_DIR'] = str(folder / 'settings')
    book = folder / '雾港'
    novel.init(book, '悬疑推理', '第三人称')
    with memory.database(book) as db:
        for n in range(1, 501):
            person = f'船员第{n}号'
            place = f'第{n % 20}号码头'
            clue = '铜锁' if n == 9 else '船票'
            body = f'{person}在{place}捡到了{clue}。' + '潮水又漫过长堤他停下脚步望着远处摇晃的灯火。\n' * 100
            facts = {'摘要': body.split('。')[0], '地点': place, '人物': {person: {'身份': '水手', '所在地': place}},
                     '伏笔': {f'信物第{n}号': '埋入'}}
            (book / f'正文卷/第{n}章.md').write_text(body, encoding='utf8')
            revision = memory.record(db, n, body, facts)
    studio.save_volumes(book, dict(before=[], volumes=[dict(first=i, title=f'卷首第{i}章') for i in range(1, 501, 100)]))
    measure('首次载入', lambda: studio.load(book, 0), 1)
    measure('载入', lambda: studio.load(book, 0))
    measure('切章', lambda: studio.load(book, 250))
    hits = measure('检索', lambda: memory.search(book, '铜锁', 501))
    assert hits['hits'][0]['chapter'] == 9
    request = dict(n=501, model='离线', mode='续写', body='船员第9号回到第9号码头。', instruction='追查铜锁')
    _, packet = measure('写前记忆', lambda: studio.prepare_write(book, request, {'离线': []}))
    context = packet['写前记忆']
    print('记忆字符', len(json.dumps(context, ensure_ascii=False)))
    print('召回章节', [row['chapter'] for row in context['hits']])
    print('目标人物', '船员第9号' in context['state']['人物'])

    def save():
        nonlocal revision
        revision = memory.save(book, 500, facts, body=body + str(revision), revision=revision)['version']

    measure('当天首次保存含备份', save, 1)
    measure('保存', save)


if __name__ == '__main__':
    with TemporaryDirectory() as directory:
        run(Path(directory))
