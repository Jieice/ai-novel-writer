"""本地年代记录和按行导入。所有时间段均包含起止年份。"""
from contextlib import contextmanager, closing
import json
import os
from pathlib import Path
import re
import sqlite3

from years import EVIDENCE
import world


@contextmanager
def storage():
    folder = Path(os.environ.get('NOVEL_SLANG_DIR') or Path.home() / '.ai-novel-writer')
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    with closing(sqlite3.connect(folder / 'slang.db')) as db, db:
        db.executescript('''
        CREATE TABLE IF NOT EXISTS preferences (name TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS terms (title TEXT PRIMARY KEY, summary TEXT, tags TEXT, updated TEXT);
        CREATE TABLE IF NOT EXISTS boards (site TEXT PRIMARY KEY, day TEXT, titles TEXT);
        CREATE TABLE IF NOT EXISTS sightings (title TEXT, site TEXT, day TEXT, PRIMARY KEY(title,site));
        CREATE TABLE IF NOT EXISTS voices (book TEXT, name TEXT, role TEXT, note TEXT, PRIMARY KEY(book,name));
        CREATE TABLE IF NOT EXISTS era_packages (book TEXT, name TEXT, enabled INTEGER, payload TEXT,
            PRIMARY KEY(book,name));
        CREATE TABLE IF NOT EXISTS story_years (book TEXT, n INTEGER, year INTEGER, PRIMARY KEY(book,n));
        CREATE TABLE IF NOT EXISTS packs (title TEXT PRIMARY KEY, summary TEXT, tags TEXT, source TEXT);
        CREATE TABLE IF NOT EXISTS periods (title TEXT, manual INTEGER, first INTEGER, last INTEGER,
            PRIMARY KEY(title,manual,first));
        CREATE INDEX IF NOT EXISTS by_period ON periods(last,first,title);
        ''')
        yield db


def year_value(value):
    if value is None or value == '':
        return None
    if type(value) is not int or not 1 <= value <= 9999:
        raise ValueError('请填写 1 到 9999 的公元年份，留空可清除')
    return value


def story(db, book, n, calendar=None):
    years = dict(db.execute('SELECT n,year FROM story_years WHERE book=? AND n IN (0,?)', (book, n)))
    when = world.chapter_date(Path(book), n, calendar) if n not in years else None
    return dict(bookYear=years.get(0), chapterYear=years.get(n), year=world.effective_year(years, n, when))


def save_story(db, book, n, data):
    for chapter, key in [(0, 'bookYear'), (n, 'chapterYear')]:
        if key not in data:
            continue
        year = year_value(data[key])
        if year:
            db.execute('INSERT OR REPLACE INTO story_years VALUES(?,?,?)', (book, chapter, year))
        else:
            db.execute('DELETE FROM story_years WHERE book=? AND n=?', (book, chapter))


def parse_periods(raw):
    if not isinstance(raw, str) or len(raw) > 180:
        raise ValueError('流行期请用年份或年份范围表示')
    if not raw.strip():
        return []
    result = []
    for part in re.split('[,，、]', raw):
        m = re.fullmatch(r'\s*([0-9]{1,4})(?:\s*[-至]\s*([0-9]{1,4}))?\s*', part)
        if not m:
            raise ValueError('流行期示例为 2010-2012，2018')
        start, end = int(m[1]), int(m[2] or m[1])
        if not 1 <= start <= end:
            raise ValueError('流行期的起止年份无效')
        result.append((start, end))
    result.sort()
    if any(b[0] <= a[1] for a, b in zip(result, result[1:])):
        raise ValueError('请合并重叠的流行期')
    return result


def set_periods(db, title, raw, manual=True):
    spans = parse_periods(raw)
    db.execute('DELETE FROM periods WHERE title=? AND manual=?', (title, manual))
    db.executemany('INSERT INTO periods VALUES(?,?,?,?)', [(title, manual, a, b) for a, b in spans])


def period_info(db, title, year):
    rows = list(db.execute('SELECT manual,first,last FROM periods WHERE title=? ORDER BY manual DESC,first', (title,)))
    manual = bool(rows and rows[0][0])
    annual = EVIDENCE.get(title)
    if manual:
        spans = [(a, b) for flag, a, b in rows if flag]
        source = '作者修订'
    elif annual:
        spans = [(y, y) for y, _ in annual]
        source = '、'.join(f'{y} {label}' for y, label in annual) if len(annual) > 1 else annual[0][1]
    else:
        spans = [(a, b) for _, a, b in rows]
        source = '年代待考'
        if spans:
            source = '导入记录，' + db.execute('SELECT source FROM packs WHERE title=?', (title,)).fetchone()[0]
    label = '，'.join(str(a) if a == b else f'{a}-{b}' for a, b in spans)
    return dict(periods=label, evidence=source, manual=manual,
                fits=not year or any(a <= year <= b for a, b in spans))


def import_rows(db, rows):
    if not isinstance(rows, list) or len(rows) > 1000:
        raise ValueError('请每批导入至多 1000 条')
    for i, row in enumerate(rows, 1):
        try:
            if not isinstance(row, dict):
                raise ValueError('应为 JSON 对象')
            values = []
            for key, size in [('title', 60), ('summary', 200), ('tags', 180), ('source', 240)]:
                value = row.get(key, '')
                if (not isinstance(value, str) or len(value) > size or not value.isprintable()
                        or (key != 'tags' and not value.strip())):
                    raise ValueError(f'请检查 {key}，最长 {size} 字')
                values.append(value.strip())
            set_periods(db, values[0], row.get('periods', ''), manual=False)
            db.execute('INSERT OR REPLACE INTO packs VALUES(?,?,?,?)', values)
        except ValueError as exc:
            raise ValueError(f'本批第 {i} 条，{exc}') from exc
    return len(rows)


def import_file(path, skip):
    if skip < 0:
        raise ValueError('跳过行数不能小于零')
    count = 0
    batch = []
    with path.open(encoding='utf-8-sig') as file, storage() as db:
        for i, line in enumerate(file, 1):
            if i <= skip:
                continue
            try:
                batch.append(json.loads(line))
            except (ValueError, RecursionError) as exc:
                raise ValueError(f'第 {i} 行 JSON 无效，已提交 {count} 条') from exc
            if len(batch) == 1000:
                count += import_rows(db, batch)
                db.commit()
                batch.clear()
        count += import_rows(db, batch)
    return dict(imported=count, skipped=skip)
