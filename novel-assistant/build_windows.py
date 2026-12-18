"""在安装 PyInstaller 的 Windows 虚拟环境中运行，生成并自测便携包。"""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import zipfile

BASE = Path(__file__).resolve().parent
VERSION = json.loads((BASE / '.claude-plugin/plugin.json').read_text(encoding='utf8'))['version']


def build():
    if sys.platform != 'win32' or sys.maxsize < 2**32:
        raise SystemExit('请使用 Windows x64 Python')
    out = BASE.parent / 'dist'
    out.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=out) as folder:
        temp = Path(folder)
        exe = temp / 'ai-novel-writer.exe'
        subprocess.run([sys.executable, '-m', 'PyInstaller', '--onefile', '--windowed', '--noupx',
                        '--log-level', 'WARN', '--name', exe.stem, '--distpath', folder,
                        '--workpath', str(temp / 'work'), '--specpath', folder,
                        '--add-data', f"{BASE / 'web'}:web", '--add-data', f"{BASE / 'templates'}:templates",
                        str(BASE / 'scripts/desktop.py')], check=True)
        package = out / f'ai-novel-writer-v{VERSION}-windows-x64.zip'
        with zipfile.ZipFile(temp / package.name, 'w', zipfile.ZIP_DEFLATED) as archive:
            archive.write(exe, exe.name)
            archive.write(Path(sys.base_prefix) / 'LICENSE.txt', 'Python-LICENSE.txt')
            archive.writestr('使用说明.txt', (
                '完整解压到可写目录，双击 ai-novel-writer.exe。加 --browser 参数可用默认浏览器打开。\r\n'
                '首次进入空书架时，输入书名并点「创建」。点击左上角书名可切换作品。\r\n'
                '无需模型就能写作。按 Ctrl+S 保存，退出前请确认已保存。升级前备份整个作品目录，包括隐藏的 .novel。\r\n'
                '使用 AI 时，点「模型」，填写自己的接口地址、模型 ID 和所需的密钥，测试连通后保存配置。\r\n'
                '本地服务需自行启动。云端服务会收到相关书稿内容，可能计费。密钥只在本次进程中有效。\r\n'
                '完整手册 https://github.com/Jieice/ai-novel-writer/blob/main/docs/guide.md\r\n'
            ))
        with zipfile.ZipFile(temp / package.name) as archive:
            archive.extractall(temp / '解压验证')
        subprocess.run([temp / '解压验证' / exe.name, '--self-test'], cwd=temp / '解压验证', check=True, timeout=120)
        (temp / package.name).replace(package)
        digest = hashlib.sha256(package.read_bytes()).hexdigest()
        package.with_suffix('.sha256').write_text(f'{digest}  {package.name}\n', encoding='ascii')
        print(package.name, digest)


if __name__ == '__main__':
    build()
