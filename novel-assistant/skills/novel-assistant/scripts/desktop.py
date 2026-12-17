"""启动本机工作台，退出时关闭本次进程创建的服务。"""
from datetime import datetime
import json
import archives
from era_sources import VERSION
from http.client import HTTPException
from queue import Empty, Queue
import re
import shelf
import os
from pathlib import Path
import sqlite3
import sys
import tempfile
from threading import Thread
import tkinter as tk
from tkinter import filedialog, messagebox, ttk
from urllib.request import build_opener, ProxyHandler, Request
import webbrowser

from novel import GENRES, init
from studio import create_server


RELEASES = 'https://github.com/Jieice/ai-novel-writer/releases/latest'


def default_library():
    """统一作品默认存放目录：源码/便携包所在项目根目录下的 books/。"""
    base = Path(sys.executable).resolve().parent if getattr(sys, 'frozen', False) else Path(__file__).resolve().parents[2]
    folder = base / 'books'
    for candidate in (base, *base.parents[:2]):
        if (candidate / 'novel-assistant').is_dir():
            folder = candidate / 'books'
            break
    folder.mkdir(parents=True, exist_ok=True)
    return folder


def discover_books(library_dir):
    """自动发现默认书库与项目根目录下的已有作品（含正文卷和项目文件）。"""
    roots = [library_dir]
    if (library_dir.parent / 'novel-assistant').is_dir():
        roots.append(library_dir.parent)
    existing = {os.path.normcase(path) for path, *_ in shelf.entries()}
    for parent in roots:
        if not parent.is_dir():
            continue
        for child in sorted(parent.iterdir()):
            if not child.is_dir() or child.name.startswith('.'):
                continue
            if (child / '正文卷').is_dir() and (child / '项目文件').is_dir():
                if os.path.normcase(str(child.resolve())) not in existing:
                    try:
                        shelf.remember(child)
                        existing.add(os.path.normcase(str(child.resolve())))
                    except (OSError, ValueError, sqlite3.Error):
                        pass


def available_version():
    request = Request(RELEASES, method='HEAD', headers={'User-Agent': 'ai-novel-writer/' + VERSION})
    with build_opener().open(request, timeout=8) as response:
        tag = response.geturl().removeprefix(RELEASES.removesuffix('latest') + 'tag/')
    if not isinstance(tag, str) or not re.fullmatch(r'v[0-9]+\.[0-9]+\.[0-9]+', tag):
        raise ValueError('版本号无法识别')
    if tuple(map(int, tag[1:].split('.'))) > tuple(map(int, VERSION.split('.'))):
        return tag
    return ''


class Launcher:
    def __init__(self, window):
        self.window = window
        self.server = None
        self.library_dir = default_library()
        window.title('AI小说创作系统')
        window.configure(bg='#f5f4f0')
        window.minsize(640, 560)
        window.protocol('WM_DELETE_WINDOW', self.close)
        style = ttk.Style(window)
        try:
            style.theme_use('clam')
        except tk.TclError:
            pass
        style.configure('TFrame', background='#f5f4f0')
        style.configure('TLabel', background='#f5f4f0', foreground='#4b5563', font=('Microsoft YaHei', 9))
        style.configure('TButton', padding=(10, 6), font=('Microsoft YaHei', 9), background='#ffffff',
                        foreground='#1c1917', bordercolor='#d6d3cd')
        style.map('TButton', background=[('active', '#e6f4f1'), ('pressed', '#cceae4')])
        style.configure('Accent.TButton', padding=(12, 8), font=('Microsoft YaHei', 10, 'bold'),
                        background='#0f766e', foreground='#ffffff', bordercolor='#0f766e')
        style.map('Accent.TButton', background=[('active', '#115e59'), ('pressed', '#134e4a')])
        style.configure('TCheckbutton', background='#f5f4f0', foreground='#4b5563', font=('Microsoft YaHei', 9))
        style.configure('Books.Treeview', rowheight=54, font=('Microsoft YaHei', 10),
                        background='#ffffff', fieldbackground='#ffffff', foreground='#1c1917', bordercolor='#e7e5e0')
        style.configure('Books.Treeview.Heading', font=('Microsoft YaHei', 9, 'bold'),
                        background='#f5f4f0', foreground='#4b5563')

        frame = tk.Frame(window, padx=28, pady=24, bg='#f5f4f0')
        frame.pack(fill='both', expand=True)
        head = tk.Frame(frame, bg='#f5f4f0')
        head.pack(fill='x')
        tk.Label(head, text='AI小说创作系统', font=('Microsoft YaHei', 18, 'bold'),
                 bg='#f5f4f0', fg='#1c1917').pack(side='left')
        tk.Label(head, text='v' + VERSION, font=('Microsoft YaHei', 9, 'bold'),
                 bg='#e6f4f1', fg='#0f766e', padx=8, pady=3).pack(side='left', padx=10)

        lib_bar = tk.Frame(frame, bg='#ffffff', highlightbackground='#e7e5e0', highlightthickness=1, padx=12, pady=8)
        lib_bar.pack(fill='x', pady=(14, 6))
        tk.Label(lib_bar, text='默认书库', font=('Microsoft YaHei', 9, 'bold'),
                 bg='#ffffff', fg='#0f766e').pack(side='left')
        tk.Label(lib_bar, text=str(self.library_dir), font=('Microsoft YaHei', 9),
                 bg='#ffffff', fg='#4b5563').pack(side='left', padx=8)
        ttk.Button(lib_bar, text='打开书库目录', command=lambda: os.startfile(self.library_dir)).pack(side='right')

        self.info = tk.StringVar(value='输入书名可直接新建到默认书库，或双击书架中的作品继续写作。')
        tk.Label(frame, textvariable=self.info, wraplength=560, justify='left', pady=8,
                 bg='#f5f4f0', fg='#6b7280', font=('Microsoft YaHei', 9)).pack(anchor='w')

        self.library = tk.Frame(frame, bg='#f5f4f0')
        self.library.pack(fill='both', expand=True)
        self.books = ttk.Treeview(self.library, columns=('genre', 'count', 'date'), height=5,
                                  selectmode='browse', style='Books.Treeview')
        for field, label, size in [('#0', '作品书架', 210), ('genre', '题材', 90),
                                   ('count', '已保存进度', 160), ('date', '最近打开', 140)]:
            self.books.heading(field, text=label, anchor='w')
            self.books.column(field, width=size)
        bar = ttk.Scrollbar(self.library, command=self.books.yview)
        self.books.configure(yscrollcommand=bar.set)
        bar.pack(side='right', fill='y')
        self.books.pack(fill='both', expand=True)
        self.books.bind('<<TreeviewSelect>>', self.describe)
        self.books.bind('<Double-1>', lambda e: self.resume() if self.books.identify_row(e.y) else None)
        self.books.bind('<Return>', lambda e: self.resume())

        self.actions = tk.Frame(frame, bg='#f5f4f0')
        self.actions.pack(fill='x', pady=(10, 12))
        for label, command in [('继续写作', self.resume), ('重新定位', self.locate), ('移出书架', self.remove),
                               ('恢复备份', self.recover)]:
            ttk.Button(self.actions, text=label, command=command).pack(side='left', padx=(0, 6))

        self.back = ttk.Button(frame, text='返回书架', command=self.back_to_books)
        if sys.argv[1:] != ['--self-test']:
            discover_books(self.library_dir)
        self.reload()

        self.create_box = tk.Frame(frame, bg='#ffffff', highlightbackground='#e7e5e0', highlightthickness=1, padx=14, pady=12)
        self.create_box.pack(fill='x', pady=(0, 8))
        create_row = tk.Frame(self.create_box, bg='#ffffff')
        create_row.pack(fill='x')
        tk.Label(create_row, text='新书名', bg='#ffffff', fg='#4b5563', font=('Microsoft YaHei', 9)).pack(side='left')
        self.book_name = ttk.Entry(create_row, width=22, font=('Microsoft YaHei', 10))
        self.book_name.pack(side='left', fill='x', expand=True, padx=(6, 10))
        self.book_name.bind('<Return>', lambda e: self.create_in_library())
        self.genre = ttk.Combobox(create_row, values=list(GENRES), state='readonly', width=14)
        self.genre.current(0)
        self.genre.pack(side='left', padx=(0, 8))
        self.new = ttk.Button(create_row, text='新建到默认书库', style='Accent.TButton', command=self.create_in_library)
        self.new.pack(side='left')

        self.open = ttk.Button(frame, text='打开已有作品文件夹（默认定位到 books/）', command=lambda: self.choose(False))
        self.open.pack(fill='x', ipady=3)
        self.link = ttk.Entry(frame, width=40)
        self.reopen = ttk.Button(frame, text='重新打开写作工作台', style='Accent.TButton', command=self.browser)
        self.folder = ttk.Button(frame, text='查看作品文件夹', command=lambda: os.startfile(self.server.root))
        ttk.Button(frame, text='退出', command=self.close).pack(side='bottom', anchor='e', pady=(12, 0))

        updates = ttk.Frame(frame)
        updates.pack(side='bottom', fill='x', pady=(8, 2))
        self.update_text = tk.StringVar(value='当前版本 v' + VERSION)
        ttk.Label(updates, textvariable=self.update_text).pack(side='left')
        self.check = ttk.Button(updates, text='检查更新', command=self.check_update)
        self.check.pack(side='right')
        self.release_link = ttk.Button(updates, text='查看发布页', command=lambda: webbrowser.open(RELEASES))
        self.release_link.pack(side='right', padx=6)
        self.automatic = tk.BooleanVar(value=True)
        ttk.Checkbutton(updates, text='启动时检查', variable=self.automatic,
                        command=self.save_preference).pack(side='right', padx=6)
        if sys.argv[1:] != ['--self-test']:
            try:
                with shelf.library() as db:
                    pref = db.execute("SELECT value FROM preferences WHERE name='startup_check'").fetchone()
                    self.automatic.set(not pref or pref[0] == '1')
            except (OSError, sqlite3.Error):
                self.automatic.set(False)
            if self.automatic.get():
                window.after_idle(self.check_update)

    def save_preference(self):
        try:
            with shelf.library() as db:
                db.execute("INSERT OR REPLACE INTO preferences VALUES ('startup_check', ?)",
                           ('1' if self.automatic.get() else '0',))
        except (OSError, sqlite3.Error):
            self.update_text.set('无法保存检查偏好')

    def check_update(self):
        if self.check.instate(['disabled']):
            return
        self.check.state(['disabled'])
        self.update_text.set('正在检查 GitHub 更新…')
        result = Queue()

        def query():
            try:
                tag = available_version()
                result.put('发现新版 ' + tag if tag else '当前 v' + VERSION + '，暂无更新')
            except (OSError, HTTPException, ValueError):
                result.put('暂时无法检查更新，可继续写作')

        def show():
            try:
                self.update_text.set(result.get_nowait())
                self.check.state(['!disabled'])
            except Empty:
                self.window.after(150, show)

        Thread(target=query, daemon=True).start()
        show()

    def recover(self):
        if self.server:
            return
        selected = self.books.selection()
        folder = Path(selected[0]) / '.novel/backups' if selected else None
        source = filedialog.askopenfilename(title='选择自己信任的作品备份', filetypes=[('作品备份', '*.zip')],
                                            initialdir=str(folder) if folder and folder.is_dir() else None)
        if not source:
            return
        target = filedialog.asksaveasfilename(title='输入恢复副本的新目录名', confirmoverwrite=False,
                                              initialdir=str(self.library_dir))
        if not target:
            return
        try:
            archives.recover(Path(source), Path(target))
        except (OSError, ValueError, sqlite3.Error) as exc:
            messagebox.showerror('恢复失败', str(exc))
            return
        self.launch(Path(target), False)

    def reload(self):
        self.books.delete(*self.books.get_children())
        self.covers = {}
        self.info.set('选择题材新建作品，或打开已有作品加入书架。')
        try:
            for path, title, genre, count, words, opened in shelf.entries():
                cover = tk.PhotoImage(width=34, height=46)
                palette = ['#30635d', '#824337', '#485876', '#735376', '#97682c']
                cover.put(palette[sum(map(ord, title)) % len(palette)], to=(0, 0, 34, 46))
                for rect in [(3, 0, 4, 46), (9, 9, 29, 11), (9, 15, 21, 16), (9, 39, 29, 40)]:
                    cover.put('#f1daac', to=rect)
                self.covers[path] = cover
                date = datetime.fromtimestamp(opened / 1e9).strftime('%Y-%m-%d %H:%M')
                self.books.insert('', 'end', iid=path, text='  ' + title, image=cover,
                                  values=(genre, f'{count} 章 · {words:,} 字', date))
            if self.covers:
                self.books.selection_set(next(iter(self.covers)))
                self.describe()
        except (OSError, sqlite3.Error) as exc:
            self.info.set(f'书架暂不可用，可以手动打开作品。{exc}')

    def describe(self, event=None):
        if self.books.selection() and not self.server:
            self.info.set(self.books.selection()[0])

    def resume(self):
        if self.books.selection() and not self.server:
            book = Path(self.books.selection()[0])
            if not book.is_dir():
                return self.locate()
            self.launch(book, False)

    def locate(self):
        if self.books.selection():
            name = filedialog.askdirectory(title='重新选择这本书所在的目录', mustexist=True,
                                           initialdir=str(self.library_dir))
            if name:
                self.launch(Path(name), False, self.books.selection()[0])

    def remove(self):
        if self.books.selection() and messagebox.askokcancel('移出书架', '只移出本机书架，保留所有作品文件。'):
            try:
                shelf.forget(self.books.selection()[0])
                self.reload()
            except (OSError, sqlite3.Error) as exc:
                messagebox.showerror('无法更新书架', str(exc))

    def back_to_books(self):
        if messagebox.askokcancel('返回书架', '请先保存版本。返回后原浏览器页面将停止工作，确定继续吗？'):
            self.stop()
            for widget in (self.link, self.reopen, self.folder, self.back):
                widget.pack_forget()
            self.library.pack(fill='both', expand=True)
            self.actions.pack(fill='x', pady=(10, 12))
            self.create_box.pack(fill='x', pady=(0, 8))
            self.open.pack(fill='x', ipady=3)
            self.reload()

    def create_in_library(self):
        title = self.book_name.get().strip()
        if not title:
            return self.choose(True)
        if any(c in title for c in '\\/:*?"<>|') or title in ('.', '..'):
            messagebox.showerror('书名无效', '书名不能包含特殊路径字符，请重新输入。')
            return
        self.book_name.delete(0, 'end')
        self.launch(self.library_dir / title, True)

    def choose(self, new):
        name = (filedialog.asksaveasfilename(title='输入新书名，将新建同名文件夹', confirmoverwrite=False,
                                             initialdir=str(self.library_dir))
                if new else filedialog.askdirectory(title='选择内含正文卷和项目文件的目录', mustexist=True,
                                                    initialdir=str(self.library_dir)))
        if not name:
            return
        self.launch(Path(name), new)

    def launch(self, book, new, previous=None):
        try:
            self.start(book, new, previous)
        except FileExistsError:
            messagebox.showerror('无法创建', '已有同名文件或目录，请换个书名。')
            return
        except (OSError, ValueError, sqlite3.Error) as exc:
            messagebox.showerror('无法打开作品', str(exc))
            return
        self.browser()

    def start(self, book, new, previous=None):
        if new:
            init(book, self.genre.get(), '作者自定')
        self.server = create_server(book)
        Thread(target=self.server.serve_forever, daemon=True).start()
        self.url = f'http://127.0.0.1:{self.server.server_port}/'
        self.info.set(f'正在写作 · {book.name}\n请保留此窗口。退出前请在浏览器中保存版本。')
        try:
            shelf.remember(book, previous)
        except (OSError, ValueError, sqlite3.Error) as exc:
            self.info.set(f'已打开作品，书架更新失败。{exc}')
        for widget in (self.library, self.actions, self.create_box, self.open):
            widget.pack_forget()
        self.link.configure(state='normal')
        self.link.delete(0, 'end')
        self.link.insert(0, self.url)
        self.link.configure(state='readonly')
        self.link.pack(fill='x')
        self.reopen.pack(fill='x', pady=10, ipady=6)
        self.folder.pack(fill='x', ipady=6)

        self.back.pack(fill='x', pady=10, ipady=6)

    def browser(self):
        if not webbrowser.open(self.url):
            messagebox.showinfo('请手动打开', '将窗口中的本机地址复制到浏览器即可。')

    def close(self):
        if self.server:
            if not messagebox.askokcancel('关闭工作台', '未保存的草稿可能丢失。已在浏览器保存并准备退出吗？'):
                return
            self.stop()
        self.window.destroy()

    def stop(self):
        self.server.shutdown()
        self.server.server_close()
        try:
            shelf.remember(self.server.root, refresh=True)
        except (OSError, ValueError, sqlite3.Error) as exc:
            messagebox.showwarning('进度未更新', str(exc))
        self.server = None


def self_test(window):
    client = build_opener(ProxyHandler({}))
    with tempfile.TemporaryDirectory() as tmp:
        os.environ['NOVEL_SLANG_DIR'] = tmp
        app = Launcher(window)
        book = Path(tmp) / '测试作品'
        for new in (True, False):
            app.start(book, new)
            try:
                for asset in ('', 'app.js', 'world.js', 'recorder.js', 'drafts.js', 'outline.js', 'relations.js', 'team.js', 'eval.js',
                              'organize.js', 'ledger.js', 'craft.js', 'notebook.js', 'insights.js', 'scenarios.js', 'style.css'):
                    with client.open(app.url + asset, timeout=10) as result:
                        if not result.read():
                            raise ValueError(asset)
                probe = dict(op='style_preview', n=1, style=dict(level='自然'), excerpt='老板又让大家加班。')
                req = Request(app.url + 'book', json.dumps(probe).encode(),
                              {'Content-Type': 'application/json', 'Origin': app.url.rstrip('/')})
                with client.open(req, timeout=10) as result:
                    expected = '用梗强度' if new else '公元 2008 年'
                    if expected not in json.load(result)['text']:
                        raise ValueError('写作要求预览失败')
                for task in [dict(op='year_save', n=1, bookYear=2008), dict(op='check', n=1, body='他打开微信。')]:
                    req = Request(app.url + 'book', json.dumps(task).encode(),
                                  {'Content-Type': 'application/json', 'Origin': app.url.rstrip('/')})
                    with client.open(req, timeout=10) as result:
                        report = json.load(result)
                        if task['op'] == 'check' and report['era']['hits'][0]['title'] != '微信':
                            raise ValueError('年代检查失败')
                data = dict(op='save', n=1, revision=0, body='水落石出。',
                            facts={'日期': '2008-06-01', '人物': {'甲': {'生日': '1990-06-02'}}}) if new else dict(op='load')
                req = Request(app.url + 'book', json.dumps(data).encode(),
                              {'Content-Type':'application/json', 'Origin':app.url.rstrip('/')})
                with client.open(req, timeout=10) as result:
                    saved = json.load(result)
                    if saved['body'] != '水落石出。' or saved['ages'] != {'甲': 17}:
                        raise ValueError('作品读取失败')
            finally:
                app.stop()
            app.reload()
            if len(app.covers) != 1 or shelf.entries()[0][3:5] != (1, 4):
                raise ValueError('书架进度错误')


if __name__ == '__main__':
    root = tk.Tk()
    if sys.argv[1:] == ['--self-test']:
        root.withdraw()
        self_test(root)
        root.destroy()
    else:
        Launcher(root)
        root.mainloop()
