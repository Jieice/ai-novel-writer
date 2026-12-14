"""可验证的格式问题和需要编辑复核的提示分开输出。"""
import argparse
import json
from pathlib import Path
import re
import sys
import sqlite3

from era_audit import audit

from export import chapter


def inspect_text(text, number):
    errors, notes, seen = [], [], {}
    lines = text.strip().splitlines()
    if lines and re.match(r'^(?:#{1,6}\s*|【)?第\d+章', lines[0]):
        if not re.search(fr'第{number}章', lines.pop(0)):
            errors.append('标题与文件章号不符')
    body = '\n'.join(lines)
    if not body.strip():
        errors.append('正文为空')
    for left, right in [('“', '”'), ('‘', '’'), ('「', '」')]:
        if body.count(left) != body.count(right):
            notes.append(f'请核对 {left}{right} 的配对')
    if body.count('"') % 2:
        notes.append('请核对直引号的配对')
    for i, line in enumerate(lines, 1):
        line = line.strip()
        if line in seen:
            notes.append(f'正文第 {i} 行与第 {seen[line]} 行相同，请确认是否有意重复')
        if line:
            seen[line] = i
    return dict(chapter=number, characters=len(re.findall(r'[一-龥]', body)),
                errors=errors, notes=notes)


def inspect_chapter(root, text, number, year=None):
    result = inspect_text(text, number)
    result['era'] = audit(root, text, number, year)
    return result


def check(root, number, year=None):
    result = inspect_chapter(root, chapter(root, number).read_text(encoding='utf-8-sig'), number, year)
    config = Path(root) / '项目文件/作品.json'
    if config.exists():
        data = json.loads(config.read_text(encoding='utf-8-sig'))
        result['editor_checklist'] = data['fields']
        result['pov'] = data['pov']
    return result


def cli():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--project', type=Path, required=True)
    parser.add_argument('--chapter', type=int, required=True)
    parser.add_argument('--year', type=int, help='仅本次检查使用的公元年份')
    parser.add_argument('--strict', action='store_true')
    parser.add_argument('--verbose', action='store_true')
    a = parser.parse_args()
    try:
        result = check(a.project, a.chapter, a.year)
    except (OSError, ValueError, KeyError, sqlite3.Error) as exc:
        print(f'[ERROR] {exc}', file=sys.stderr)
        return 3
    print(json.dumps(result, ensure_ascii=False, indent=2))
    if result['errors']:
        return 1
    return 2 if a.strict and result['notes'] else 0
