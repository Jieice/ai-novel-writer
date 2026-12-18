"""单窗口启动本机写作工作台，关闭窗口后自动保存书架进度并退出服务。"""
import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
import sys
import tempfile
from threading import Event, Thread
from urllib.request import build_opener, ProxyHandler, Request
import webbrowser

import local_runner
import shelf
from studio import create_server, default_library, discover_books


def find_app_browser():
    """查找本机支持 --app 独立单窗口模式的 Edge 或 Chrome。"""
    candidates = []
    if sys.platform == 'win32':
        for env in ('ProgramFiles(x86)', 'ProgramFiles', 'LOCALAPPDATA'):
            base = os.environ.get(env)
            if not base:
                continue
            candidates.append(Path(base) / 'Microsoft/Edge/Application/msedge.exe')
            candidates.append(Path(base) / 'Google/Chrome/Application/chrome.exe')
    for name in ('msedge', 'google-chrome', 'chromium', 'chromium-browser'):
        found = shutil.which(name)
        if found:
            candidates.append(Path(found))
    for path in candidates:
        if path.is_file():
            return path
    return None


def pick_initial_book(library_dir):
    discover_books(library_dir)
    for path, *_ in shelf.entries():
        candidate = Path(path)
        if (candidate / '正文卷').is_dir() and (candidate / '项目文件').is_dir():
            return candidate
    return None


def open_single_window(url, browser_mode=False):
    if not browser_mode:
        browser = find_app_browser()
        if browser is not None:
            profile_dir = Path.home() / '.ai-novel-writer' / 'app-window'
            profile_dir.mkdir(parents=True, exist_ok=True)
            cmd = [
                str(browser),
                f'--app={url}',
                f'--user-data-dir={profile_dir}',
                '--no-first-run',
                '--no-default-browser-check',
                '--window-size=1440,900',
            ]
            kwargs = {}
            if sys.platform == 'win32':
                kwargs['creationflags'] = getattr(subprocess, 'CREATE_NO_WINDOW', 0)
            subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, **kwargs)
            return
    webbrowser.open(url)


def run_app(browser_mode=False):
    library_dir = default_library()
    initial_book = pick_initial_book(library_dir)
    done = Event()

    def trigger_stop():
        done.set()

    server = create_server(initial_book, 0, library_dir=library_dir, on_idle=trigger_stop)
    url = f'http://127.0.0.1:{server.server_port}/'
    thread = Thread(target=server.serve_forever, daemon=True)
    thread.start()
    # 优先预热灵感聊，写作和洗稿按需切换。
    Thread(target=local_runner.auto_start_default, daemon=True).start()

    try:
        open_single_window(url, browser_mode=browser_mode)
        # 若 90 秒内窗口完全未连上，也自动安全退出，避免残留后台进程
        waited = 0.0
        while not done.is_set():
            if done.wait(0.5):
                break
            waited += 0.5
            with server.session_lock:
                connected_ever = server.ever_connected
            if not connected_ever and waited >= 90.0:
                break
    except KeyboardInterrupt:
        pass
    finally:
        server.shutdown_event.set()
        if server.root is not None:
            try:
                shelf.remember(server.root, refresh=True)
            except (OSError, ValueError, sqlite3.Error):
                pass
        local_runner.stop_managed()
        server.shutdown()
        server.server_close()


def self_test():
    client = build_opener(ProxyHandler({}))
    with tempfile.TemporaryDirectory() as tmp:
        os.environ['NOVEL_SLANG_DIR'] = tmp
        lib = Path(tmp) / 'books'
        lib.mkdir(parents=True, exist_ok=True)
        server = create_server(None, 0, library_dir=lib)
        url = f'http://127.0.0.1:{server.server_port}/'
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()

        def post(payload):
            req = Request(
                url + 'book',
                json.dumps(payload).encode('utf-8'),
                {'Content-Type': 'application/json', 'Origin': url.rstrip('/')},
            )
            with client.open(req, timeout=10) as result:
                return json.load(result)

        try:
            for asset in ('', 'studio-next.js', 'studio-next.css'):
                with client.open(url + asset, timeout=10) as result:
                    if not result.read():
                        raise ValueError(asset)
            # 1. 无书初始状态应提示进入书架
            empty = post(dict(op='load', n=0))
            if not empty.get('needsBook'):
                raise ValueError('无作品时应返回 needsBook')
            # 2. 通过网页书架新建作品
            created = post(dict(op='shelf_create', title='测试作品', genre='悬疑推理'))
            if created.get('title') != '测试作品':
                raise ValueError('网页新建作品失败')
            # 3. 写作要求预览 + 年代检查 + 存读
            preview = post(dict(op='style_preview', n=1, style=dict(level='自然'), excerpt='老板又让大家加班。'))
            if '用梗强度' not in preview['text']:
                raise ValueError('写作要求预览失败')
            post(dict(op='year_save', n=1, bookYear=2008))
            report = post(dict(op='check', n=1, body='他打开微信。'))
            if report['era']['hits'][0]['title'] != '微信':
                raise ValueError('年代检查失败')
            saved = post(dict(op='save', n=1, revision=0, body='水落石出。',
                              facts={'日期': '2008-06-01', '人物': {'甲': {'生日': '1990-06-02'}}}))
            if saved['body'] != '水落石出。' or saved['ages'] != {'甲': 17}:
                raise ValueError('作品读取失败')
            shelf.remember(server.root, refresh=True)
            entries = shelf.entries()
            if len(entries) != 1 or entries[0][3:5] != (1, 4):
                raise ValueError('书架进度错误')
            # 在便携包内验证连写、导入和写作工具均可访问，不请求模型。
            current = post(dict(op='batch_status', bookId=created['bookId']))['current']
            if len(current) != 1 or current[0]['id'] != saved['revision']:
                raise ValueError('连写目录与正文不一致')
            parts = post(dict(op='import_preview', text='第2章 港口\n风吹过码头。'))['parts']
            if parts[0]['title'] != '港口' or '剧情分析' not in post(dict(op='prompts_load'))['prompts']:
                raise ValueError('导入预览或提示词读取失败')
            if post(dict(op='knowledge_load'))['enabled']:
                raise ValueError('新书默认应关闭资料引用')
            # 4. 验证书架列表与切换
            listed = post(dict(op='shelf_list'))
            if not listed['books'] or not listed['books'][0]['active']:
                raise ValueError('书架列表异常')
            switched = post(dict(op='shelf_switch', path=listed['books'][0]['path']))
            if switched['body'] != '水落石出。':
                raise ValueError('书架切换失败')
        finally:
            server.shutdown_event.set()
            server.shutdown()
            server.server_close()


if __name__ == '__main__':
    if '--self-test' in sys.argv[1:]:
        self_test()
    else:
        run_app(browser_mode='--browser' in sys.argv[1:])
