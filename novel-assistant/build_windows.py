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
            archive.writestr('使用说明.txt', '解压后双击 ai-novel-writer.exe。新建作品时输入书名，打开旧书时选择包含正文卷和项目文件的目录。'
                             '请保留启动窗口，保存版本后再退出。可在模型设置中按需填写服务信息。模型权重和密钥由用户提供。')
        with zipfile.ZipFile(temp / package.name) as archive:
            archive.extractall(temp / '解压验证')
        subprocess.run([temp / '解压验证' / exe.name, '--self-test'], cwd=temp / '解压验证', check=True, timeout=120)
        (temp / package.name).replace(package)
        digest = hashlib.sha256(package.read_bytes()).hexdigest()
        package.with_suffix('.sha256').write_text(f'{digest}  {package.name}\n', encoding='ascii')
        print(package.name, digest)


if __name__ == '__main__':
    build()
