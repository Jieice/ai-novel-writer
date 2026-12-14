"""作品快照只保存创作资料，恢复到全新的目录。"""
from datetime import date, datetime
from hashlib import sha256
import json
from pathlib import Path, PurePosixPath
import tempfile
from zipfile import BadZipFile, ZipFile, ZIP_DEFLATED

import memory

DB = '.novel/story.db'
FOLDERS = ('正文卷', '项目文件')


def sources(root):
    for name in FOLDERS:
        todo = [root / name]
        while todo:
            item = todo.pop()
            if item.is_symlink() or item.resolve() != root.resolve() / item.relative_to(root):
                raise ValueError(f'备份不支持链接 {item.name}')
            if item.is_dir():
                todo.extend(item.iterdir())
            elif item.is_file():
                yield item
    for item in root.glob('第*章.json'):
        if item.is_file() and not item.is_symlink():
            yield item


def pack(root, *, automatic=False):
    folder = root / '.novel/backups'
    folder.mkdir(exist_ok=True)
    filename = 'auto-' + date.today().isoformat() if automatic else 'manual-' + datetime.now().strftime('%Y%m%d-%H%M%S-%f')
    dest = folder / (filename + '.zip')
    if automatic and dest.is_file():
        return dest
    with tempfile.TemporaryDirectory(dir=folder) as tmp:
        archive = Path(tmp) / 'book.zip'
        copy = Path(tmp) / 'story.db'
        memory.snapshot_db(root / DB, copy)
        hashes = {}
        with ZipFile(archive, 'x', compression=ZIP_DEFLATED) as out:
            for path in [copy, *sources(root)]:
                name = DB if path == copy else path.relative_to(root).as_posix()
                raw = path.read_bytes()
                hashes[name] = sha256(raw).hexdigest()
                out.writestr(name, raw)
            out.writestr('manifest.json', json.dumps(hashes))
        with ZipFile(archive) as check:
            if check.testzip() is not None:
                raise ValueError('备份校验失败')
        archive.rename(dest)
    return dest


def backup(root):
    with memory.database(root):
        return str(pack(root))


def recover(archive, dest):
    if dest.exists() or dest.is_symlink():
        raise FileExistsError(f'恢复目录已存在 {dest}')
    dest.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=dest.parent) as tmp:
        book = Path(tmp) / 'book'
        for folder in (*FOLDERS, '.novel'):
            (book / folder).mkdir(parents=True)
        try:
            with ZipFile(archive) as src:
                hashes = json.loads(src.read('manifest.json'))
                if (not isinstance(hashes, dict) or DB not in hashes or
                        sorted(src.namelist()) != sorted([*hashes, 'manifest.json'])):
                    raise ValueError('作品备份清单不完整')
                for name, digest in hashes.items():
                    path = PurePosixPath(name)
                    allowed = (name == DB or (len(path.parts) > 1 and path.parts[0] in FOLDERS)
                               or (len(path.parts) == 1 and path.match('第*章.json')))
                    if (not allowed or '..' in path.parts or chr(92) in name or ':' in name
                            or path.as_posix() != name or path.is_absolute()):
                        raise ValueError('备份文件名无效')
                    raw = src.read(name)
                    if sha256(raw).hexdigest() != digest:
                        raise ValueError('备份内容校验失败')
                    target = book / path
                    target.parent.mkdir(parents=True, exist_ok=True)
                    with target.open('xb') as out:
                        out.write(raw)
        except (BadZipFile, KeyError, RuntimeError) as exc:
            raise ValueError('无法读取作品备份') from exc
        with memory.database(book) as db:
            if db.execute('PRAGMA quick_check').fetchone()[0] != 'ok':
                raise ValueError('备份数据库损坏')
            db.execute('SELECT id,n,body,facts,created FROM current LIMIT 0')
        if dest.exists() or dest.is_symlink():
            raise FileExistsError(f'恢复目录已存在 {dest}')
        book.rename(dest)
    return str(dest)
