"""AI小说创作系统的命令行入口。"""
import argparse
import json
from pathlib import Path
import shutil
import sys
import sqlite3
import subprocess
import archives
import editorial
import identity
import memory

from export import export, export_book
from review import check

GENRES = {
    '通用': '人物 目标 阻力 代价',
    '玄幻修仙': '境界 功法 法宝 宗门 修炼资源',
    '都市神豪': '资产 公司 人脉 产业 消费',
    '年代乡土': '年代 物价 政策 地域习俗',
    '悬疑推理': '线索 证词 嫌疑人 时间线 信息差',
    '末日生存': '物资 基地 人员 探索区域',
    '女频言情': '感情进度 关系 误会 情绪节点',
    '历史架空': '官职 势力 地理 历史事件',
    '无限流': '副本 规则 道具 积分 任务',
}


def init(root, genre, pov):
    fields = GENRES[genre].split()
    root.mkdir(parents=True, exist_ok=False)
    docs = root / '项目文件'
    base = Path(sys._MEIPASS) if getattr(sys, 'frozen', False) else Path(__file__).resolve().parents[1]
    shutil.copytree(base / 'templates/项目文件', docs)
    (root / '正文卷').mkdir()
    config = dict(title=root.name, genre=genre, pov=pov, fields=fields)
    (docs / '作品.json').write_text(json.dumps(config, ensure_ascii=False, indent=2), encoding='utf8')
    outline = docs / '小说大纲.md'
    outline.write_text(outline.read_text(encoding='utf8').replace('小说名称', root.name, 1)
                       .replace('[待填写]', root.name, 1), encoding='utf8')
    (docs / '题材追踪.md').write_text(f'# {genre} · {pov}\n\n' + ''.join(
        f'## {field}\n\n' for field in fields), encoding='utf8')
    return config


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest='cmd', required=True)
    terms = sub.add_parser('import-terms', help='分批导入本地 JSONL 年代词库')
    terms.add_argument('file', type=Path)
    terms.add_argument('--skip', type=int, default=0, help='跳过已导入行数')
    create = sub.add_parser('init', help='创建新书')
    create.add_argument('root', type=Path)
    create.add_argument('--genre', choices=GENRES, default='通用')
    create.add_argument('--pov', default='作者自定')
    sub.add_parser('backup', help='备份作品').add_argument('root', type=Path)
    recover = sub.add_parser('recover', help='从作品备份恢复到新目录')
    recover.add_argument('archive', type=Path)
    recover.add_argument('dest', type=Path)
    search = sub.add_parser('search', help='检索已保存的正文和章节事实')
    search.add_argument('root', type=Path)
    search.add_argument('query')
    search.add_argument('--before', type=int, help='仅查指定章之前的内容')
    search.add_argument('--offset', type=int, default=0)
    sub.add_parser('sync').add_argument('root', type=Path)
    sub.add_parser('audit', help='复核全书已保存的章节事实与年代').add_argument('root', type=Path)
    sub.add_parser('stats').add_argument('root', type=Path)
    batch = sub.add_parser('export-book', help='将已保存章节合并或分章导出')
    batch.add_argument('root', type=Path)
    batch.add_argument('--mode', choices=['single', 'split'], default='single')
    batch.add_argument('--first', type=int)
    batch.add_argument('--last', type=int)
    for name in ('check', 'export', 'save', 'context', 'history', 'restore', 'branch', 'review', 'extract'):
        p = sub.add_parser(name)
        p.add_argument('root', type=Path)
        p.add_argument('number', type=int)
        if name == 'check':
            p.add_argument('--year', type=int, help='仅本次检查使用的公元年份')
            p.add_argument('--strict', action='store_true')
        elif name == 'export':
            p.add_argument('--output', type=Path)
            p.add_argument('--force', action='store_true')
        elif name == 'branch':
            p.add_argument('dest', type=Path)
        elif name in ('review', 'extract'):
            p.add_argument('--models', type=Path, required=name == 'extract')
            if name == 'review':
                p.add_argument('--full', action='store_true')
                p.add_argument('--query', default='')
        elif name == 'save':
            p.add_argument('--facts', type=Path)
        elif name == 'context':
            p.add_argument('--query', default='')
        elif name == 'restore':
            p.add_argument('version', type=int)
    web = sub.add_parser('studio', help='本机写作工作台')
    web.add_argument('root', type=Path)
    web.add_argument('--port', type=int, default=0)
    web.add_argument('--models', type=Path, help='本地模型命令配置 JSON 文件')
    a = parser.parse_args()
    if a.cmd == 'studio':
        from studio import load_model_config, serve
        models, timeout = load_model_config(a.models)
        return serve(a.root, a.port, models, timeout)
    if getattr(a, 'number', 1) < 1:
        parser.error('章号必须大于零')
    if a.cmd == 'import-terms':
        from lexicon import import_file
        result = import_file(a.file, a.skip)
    elif a.cmd == 'init':
        result = init(a.root, a.genre, a.pov)
    elif a.cmd == 'backup':
        result = archives.backup(a.root)
    elif a.cmd == 'recover':
        result = archives.recover(a.archive, a.dest)
    elif a.cmd == 'audit':
        from continuity import audit
        result = audit(a.root)
    elif a.cmd == 'export-book':
        result = export_book(a.root, a.mode, a.first, a.last)
    elif a.cmd == 'stats':
        result = editorial.stats(a.root)
    elif a.cmd == 'branch':
        result = editorial.branch(a.root, a.number, a.dest)
    elif a.cmd in ('review', 'extract'):
        models = None
        if a.models:
            models = json.loads(a.models.read_text(encoding='utf-8-sig'))
            if not isinstance(models, dict):
                raise ValueError('模型配置必须是 JSON 对象')
        if a.cmd == 'extract':
            result = editorial.extract(a.root, a.number, models)
        else:
            result = editorial.review(a.root, a.number, a.full, models, a.query)
    elif a.cmd == 'search':
        result = memory.search(a.root, a.query, a.before, a.offset)
    elif a.cmd == 'sync':
        result = memory.sync(a.root)
    elif a.cmd == 'save':
        facts = json.loads(a.facts.read_text(encoding='utf-8-sig'), object_pairs_hook=identity.unique) if a.facts else None
        result = memory.save(a.root, a.number, facts)
    elif a.cmd == 'history':
        result = memory.history(a.root, a.number)
    elif a.cmd == 'restore':
        result = memory.save(a.root, a.number, restore=a.version)
    elif a.cmd == 'context':
        result = memory.context(a.root, a.number, a.query)
    elif a.cmd == 'check':
        result = check(a.root, a.number, a.year)
    else:
        result = str(export(a.root, a.number, a.output, a.force))
    print(json.dumps(result, ensure_ascii=False, indent=2))
    if a.cmd == 'check' and result['errors']:
        return 1
    if a.cmd == 'check' and a.strict and result['notes']:
        return 2
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except (OSError, ValueError, KeyError, sqlite3.Error, subprocess.TimeoutExpired) as exc:
        print(f'[ERROR] {exc}', file=sys.stderr)
        sys.exit(3)
