"""按 Git 清单打包独立技能，防止夹带本地作品和运行缓存。"""
from pathlib import Path
import subprocess
from zipfile import ZipFile, ZIP_DEFLATED

BASE = Path(__file__).resolve().parent
SKILL = BASE / 'skills/novel-assistant'


def build():
    files = subprocess.check_output(['git', 'ls-files', '-z'], cwd=SKILL).decode('utf8').split(chr(0))
    files = [name for name in files if name]
    if 'SKILL.md' not in files or 'scripts/novel.py' not in files:
        raise ValueError('缺少独立技能入口')
    for name in files:
        if name != 'SKILL.md' and not name.startswith(('scripts/', 'templates/', 'web/')):
            raise ValueError(name)
        if (SKILL / name).is_symlink() or (SKILL / name).read_bytes() != (BASE / name).read_bytes():
            raise ValueError('独立技能与工作台不一致，检查 ' + name)
    output = BASE.parent / 'dist/novel-assistant-skill.zip'
    output.parent.mkdir(exist_ok=True)
    with ZipFile(output, 'w', ZIP_DEFLATED, compresslevel=9) as bundle:
        for name in files:
            bundle.write(SKILL / name, 'novel-assistant/' + name)
    with ZipFile(output) as bundle:
        if bundle.testzip() is not None:
            raise ValueError('技能包校验失败')
    print(output.name, len(files))


if __name__ == '__main__':
    build()
