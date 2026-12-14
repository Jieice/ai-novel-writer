"""将指定章节导出为番茄工具可读取的 UTF-8 文本。"""
import argparse
from datetime import datetime
import tempfile
import re
from pathlib import Path


def chapter(root, number):
    folder = Path(root) / '正文卷'
    matches = [p for p in folder.iterdir() if p.is_file() and not p.is_symlink()
               and p.suffix.lower() in ('.md', '.txt') and p.name.startswith(f'第{number}章')]
    if number <= 0 or len(matches) != 1:
        raise ValueError(f'第{number}章匹配到 {len(matches)} 个文件，请检查章号和重名文件')
    return matches[0]


def plain_text(text):
    text = re.sub(r'^(?:#{1,6}|>)\s*', '', text, flags=re.M)
    text = re.sub(r'\[(.*?)\]\([^)]+\)', r'\1', text).replace('**', '').strip()
    if not text:
        raise ValueError('正文为空')
    return text


def export(root, number, output=None, force=False):
    root = Path(root).resolve()
    source = chapter(root, number)
    text = source.read_text(encoding='utf-8-sig')
    text = plain_text(text)
    folder = (Path(output) if output else root / '导出' / 'chapters') / root.name
    folder.mkdir(parents=True, exist_ok=True)
    dest = folder / f'{number:03} {source.stem}.txt'
    if source.resolve() == dest.resolve() or dest.is_symlink():
        raise ValueError('导出位置无效')
    with dest.open('w' if force else 'x', encoding='utf-8') as f:
        f.write(text + '\n')
    return dest


def export_book(root, mode, first=None, last=None):
    import memory
    if mode not in ('single', 'split'):
        raise ValueError('请选择合并或分章导出')
    if any(n is not None and (type(n) is not int or not 1 <= n < 2**63) for n in (first, last)):
        raise ValueError('章号无效')
    root = Path(root).resolve()
    folder = root / '导出'
    if folder.is_symlink() or folder.resolve() != folder:
        raise ValueError('导出目录不支持链接')
    folder.mkdir(exist_ok=True)
    # 先完成整批校验和写入，避免中途失败留下不完整的交稿目录。
    with tempfile.TemporaryDirectory(dir=folder) as tmp:
        stage = Path(tmp) / 'batch'
        stage.mkdir()
        with memory.database(root) as db:
            low, high = db.execute('SELECT min(n),max(n) FROM current').fetchone()
            first, last = first or low, last or high
            if not low or first > last:
                raise ValueError('请检查已保存章节和导出的起止章号')
            rows = db.execute('SELECT n,body FROM current WHERE n BETWEEN ? AND ? ORDER BY n', (first, last))
            count = 0
            width = max(3, len(str(last)))
            for n, body in rows:
                if n != first + count:
                    raise ValueError(f'缺少已保存的第{first + count}章')
                text = plain_text(body)
                if mode == 'split':
                    (stage / f'{n:0{width}} 第{n}章.txt').write_text(text + '\n', encoding='utf8')
                else:
                    if not re.match(r'^第[0-9零〇一二两三四五六七八九十百千万]+章', text):
                        text = f'第{n}章\n\n{text}'
                    with (stage / f'{root.name}.txt').open('a', encoding='utf8') as out:
                        out.write(('\n\n' if count else '') + text + '\n')
                count += 1
            if count != last - first + 1:
                raise ValueError(f'缺少已保存的第{first + count}章')
        kind = '合并' if mode == 'single' else '分章'
        dest = folder / f'{kind}_{first}-{last}_{datetime.now():%Y%m%d-%H%M%S-%f}'
        stage.rename(dest)
    return dict(count=count, path=str(dest / (root.name + '.txt') if mode == 'single' else dest))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--project', required=True)
    parser.add_argument('--chapter', type=int, required=True)
    parser.add_argument('--output')
    parser.add_argument('--force', action='store_true')
    args = parser.parse_args()
    try:
        print(export(args.project, args.chapter, args.output, args.force))
    except (OSError, ValueError) as exc:
        parser.error(str(exc))
