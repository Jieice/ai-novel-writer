"""启动本机工作台，退出时关闭本次进程创建的服务。"""
import json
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

    def choose(self, new):
        name = (filedialog.asksaveasfilename(title='输入新书名，将新建同名文件夹', confirmoverwrite=False)
                if new else filedialog.askdirectory(title='选择内含正文卷和项目文件的目录', mustexist=True))
        if not name:
            return
        try:
            self.start(Path(name), new)
        except FileExistsError:
            messagebox.showerror('无法创建', '已有同名文件或目录，请换个书名。')
            return
        except (OSError, ValueError, sqlite3.Error) as exc:
            messagebox.showerror('无法打开作品', str(exc))
            return
        self.browser()

    def start(self, book, new):
        if new:
            init(book, self.genre.get(), '作者自定')
        self.server = create_server(book)
        Thread(target=self.server.serve_forever, daemon=True).start()
        self.url = f'http://127.0.0.1:{self.server.server_port}/'
        self.info.set(f'正在写作 · {book.name}\n请保留此窗口。退出前请在浏览器中保存版本。')
        for widget in (self.genre, self.new, self.open):
            widget.pack_forget()
        self.link.insert(0, self.url)
        self.link.configure(state='readonly')
        self.link.pack(fill='x')
        self.reopen.pack(fill='x', pady=10, ipady=6)
        self.folder.pack(fill='x', ipady=6)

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
        self.server = None


def self_test(app):
    client = build_opener(ProxyHandler({}))
    with tempfile.TemporaryDirectory() as tmp:
        os.environ['NOVEL_SLANG_DIR'] = tmp
        book = Path(tmp) / '测试作品'
        for new in (True, False):
            app.start(book, new)
            try:
                for asset in ('', 'app.js', 'world.js', 'recorder.js', 'drafts.js', 'style.css'):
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


if __name__ == '__main__':
    root = tk.Tk()
    if sys.argv[1:] == ['--self-test']:
        root.withdraw()
        self_test(Launcher(root))
        root.destroy()
    else:
        Launcher(root)
        root.mainloop()
