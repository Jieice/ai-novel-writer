"""将指定章节导出为番茄工具可读取的 UTF-8 文本。"""
import argparse
import re
from pathlib import Path


def chapter(root, number):
    folder = Path(root) / '正文卷'
    matches = [p for p in folder.iterdir() if p.is_file() and not p.is_symlink()
               and p.suffix.lower() in ('.md', '.txt') and p.name.startswith(f'第{number}章')]
    if number <= 0 or len(matches) != 1:
        raise ValueError(f'第{number}章匹配到 {len(matches)} 个文件，请检查章号和重名文件')
    return matches[0]


def export(root, number, output=None, force=False):
    root = Path(root).resolve()
    source = chapter(root, number)
    text = source.read_text(encoding='utf-8-sig')
    text = re.sub(r'^(?:#{1,6}|>)\s*', '', text, flags=re.M)
    text = re.sub(r'\[(.*?)\]\([^)]+\)', r'\1', text).replace('**', '').strip()
    if not text:
        raise ValueError('正文为空')
    folder = (Path(output) if output else root / '导出' / 'chapters') / root.name
    folder.mkdir(parents=True, exist_ok=True)
    dest = folder / f'{number:03} {source.stem}.txt'
    if source.resolve() == dest.resolve() or dest.is_symlink():
        raise ValueError('导出位置无效')
    with dest.open('w' if force else 'x', encoding='utf-8') as f:
        f.write(text + '\n')
    return dest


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
