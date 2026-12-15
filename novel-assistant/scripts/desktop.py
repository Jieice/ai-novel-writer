"""启动本机工作台，退出时关闭本次进程创建的服务。"""
from datetime import datetime
import json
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


class Launcher:
    def __init__(self, window):
        self.window = window
        self.server = None
        window.title('AI小说创作系统')
        window.configure(bg='#f8f7f1')
        window.protocol('WM_DELETE_WINDOW', self.close)
        frame = tk.Frame(window, padx=32, pady=28, bg='#f8f7f1')
        frame.pack(fill='both', expand=True)
        tk.Label(frame, text='AI小说创作系统', font=('Microsoft YaHei', 19, 'bold'),
                 bg='#f8f7f1', fg='#153d38').pack(anchor='w')
        self.info = tk.StringVar(value='新建作品时，请选择保存位置并输入书名。')
        tk.Label(frame, textvariable=self.info, wraplength=400, justify='left', pady=16,
                 bg='#f8f7f1', fg='#44625a').pack(anchor='w')
        self.library = tk.Frame(frame, bg='#f8f7f1')
        self.library.pack(fill='both', expand=True)
        self.books = ttk.Treeview(self.library, columns=('genre', 'count', 'date'), height=5,
                                  selectmode='browse', style='Books.Treeview')
        ttk.Style(window).configure('Books.Treeview', rowheight=58)
        for field, label, size in [('#0', '作品书架', 196), ('genre', '题材', 90),
                                   ('count', '已保存进度', 174), ('date', '最近打开', 145)]:
            self.books.heading(field, text=label, anchor='w')
            self.books.column(field, width=size)
        bar = ttk.Scrollbar(self.library, command=self.books.yview)
        self.books.configure(yscrollcommand=bar.set)
        bar.pack(side='right', fill='y')
        self.books.pack(fill='both', expand=True)
        self.books.bind('<<TreeviewSelect>>', self.describe)
        self.books.bind('<Double-1>', lambda e: self.resume() if self.books.identify_row(e.y) else None)
        self.books.bind('<Return>', lambda e: self.resume())
        self.actions = tk.Frame(frame, bg='#f8f7f1')
        self.actions.pack(fill='x', pady=12)
        for label, command in [('继续写作', self.resume), ('重新定位', self.locate), ('移出书架', self.remove)]:
            ttk.Button(self.actions, text=label, command=command).pack(side='left', padx=3, ipady=3)
        self.back = ttk.Button(frame, text='返回书架', command=self.back_to_books)
        self.reload()
        self.genre = ttk.Combobox(frame, values=list(GENRES), state='readonly', width=38)
        self.genre.current(0)
        self.genre.pack(fill='x')
        self.new = ttk.Button(frame, text='按所选题材新建作品', command=lambda: self.choose(True))
        self.open = ttk.Button(frame, text='打开已有作品文件夹', command=lambda: self.choose(False))
        self.new.pack(fill='x', pady=10, ipady=6)
        self.open.pack(fill='x', ipady=6)
        self.link = ttk.Entry(frame, width=40)
        self.reopen = ttk.Button(frame, text='重新打开写作工作台', command=self.browser)
        self.folder = ttk.Button(frame, text='查看作品文件夹', command=lambda: os.startfile(self.server.root))
        ttk.Button(frame, text='退出', command=self.close).pack(side='bottom', anchor='e', pady=(16, 0))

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
            name = filedialog.askdirectory(title='重新选择这本书所在的目录', mustexist=True)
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
            self.actions.pack(fill='x', pady=12)
            self.genre.pack(fill='x')
            self.new.pack(fill='x', pady=10, ipady=6)
            self.open.pack(fill='x', ipady=6)
            self.reload()

    def choose(self, new):
        name = (filedialog.asksaveasfilename(title='输入新书名，将新建同名文件夹', confirmoverwrite=False)
                if new else filedialog.askdirectory(title='选择内含正文卷和项目文件的目录', mustexist=True))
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
        for widget in (self.library, self.actions, self.genre, self.new, self.open):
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
                for asset in ('', 'app.js', 'world.js', 'recorder.js', 'drafts.js', 'outline.js', 'relations.js', 'team.js',
                              'notebook.js', 'insights.js', 'scenarios.js', 'style.css'):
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
